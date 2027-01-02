// SPDX-License-Identifier: GPL-3.0-or-later
use super::wire::Request;
use crate::{
    PassClient, PassClientContext,
    domain::{PersonalAccessTokenId, ShareId, ShareRole, TargetType},
};
use anyhow::{Result, ensure};
use sha2::{Digest, Sha256};
use std::time::{SystemTime, UNIX_EPOCH};
use zeroize::Zeroizing;

pub(super) fn now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_secs() as i64)
}

pub(super) fn handle(id: &str) -> String {
    hex::encode(Sha256::digest(id.as_bytes()))
}

pub(super) fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 512
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"-_=".contains(&b))
}

// Recheck the non-display ID of the vault. Duplicate labels are never enough.
pub(super) async fn resolve<C: PassClientContext>(
    client: &PassClient<C>,
    name: &str,
) -> Result<ShareId> {
    ensure!(client.is_user_account());
    client.clear_cache().await;
    let vaults = client.list_vaults().await?;
    let mut matches = vaults.into_iter().filter(|v| v.content.name == name);
    let vault = matches
        .next()
        .ok_or_else(|| anyhow::anyhow!("vault unavailable"))?;
    ensure!(matches.next().is_none() && valid_id(vault.share_id.value()));
    Ok(vault.share_id)
}

// No caller outside the native host can supply a token, an access role or a grant target.
pub(super) async fn issue<C: PassClientContext>(
    client: &PassClient<C>,
    req: &Request,
    vault: &ShareId,
    journal: &dyn Journal,
) -> Result<String> {
    ensure!(client.is_user_account());
    // The biometric prompt may have stayed open while the owner changed
    // vaults. Re-resolve the exact name and share before any mutation.
    ensure!(resolve(client, &req.vault).await? == *vault);
    let start = now();
    ensure!(start > 0 && req.deadline > start && req.deadline - start <= 300);
    let expiry = start + 3600;
    let name = format!("Passie-{}", &req.topic[..20]);
    // Reserve before the first mutation. Ambiguous creation outcomes stay visible.
    ensure!(journal.reserve(&req.topic, expiry));
    let issued = client
        .create_personal_access_token_with_name(&name, expiry, true)
        .await?;
    let secret = Zeroizing::new(issued.env_var);
    drop(Zeroizing::new(issued.token));
    // Never send an untrusted path segment to grant or DELETE. The durable
    // reservation stays pending for inventory recovery by unique name and expiry.
    ensure!(valid_id(&issued.id));
    let id = PersonalAccessTokenId::new(issued.id);
    let checked = async {
        ensure!(journal.created(&req.topic, id.value()));
        ensure!(issued.expire_time == Some(expiry) && issued.name == name && now() < req.deadline);
        let inventory = client.list_personal_access_token_summaries().await?;
        let mut found = inventory.iter().filter(|v| v.id == id.value());
        let item = found
            .next()
            .ok_or_else(|| anyhow::anyhow!("missing agent"))?;
        ensure!(
            found.next().is_none()
                && item.pass_agent
                && item.expire_time == Some(expiry)
                && item.name == name
        );
        ensure!(now() < req.deadline);
        client
            .grant_personal_access_token_access(&id, vault, None, &ShareRole::Viewer)
            .await?;
        // The public resolved-access DTO omits the parent share ID. Only accept
        // one exact owner share in the original provider response.
        let access = client.fetch_personal_access_token_access(&id).await?;
        let [one] = access.as_slice() else {
            anyhow::bail!("unexpected grant count")
        };
        ensure!(
            one.target_type == TargetType::Vault.value()
                && one.parent_share_id == vault.value()
                && valid_id(&one.share_id)
                && one.share_role_id == ShareRole::Viewer.value()
                && one.expire_time.is_none_or(|t| t > now() && t <= expiry)
        );
        ensure!(now() >= start && now() < req.deadline);
        req.seal(&secret)
    }
    .await;
    if checked.is_err() && client.delete_personal_access_token(&id).await.is_ok() {
        journal.removed(&req.topic);
    }
    checked
}

pub(super) trait Journal {
    fn reserve(&self, topic: &str, expiry: i64) -> bool;
    fn created(&self, topic: &str, id: &str) -> bool;
    fn removed(&self, topic: &str);
}
