// SPDX-License-Identifier: GPL-3.0-or-later
//! Grant to an existing, dedicated, empty agent. No response transport.
use super::{
    discovery::{choose, displayable, eligible},
    issuer::{handle, now, valid_id},
    phone::PhonePlatform,
};
use crate::{
    PassClient, PassClientContext,
    domain::{ItemContent, ItemId, PersonalAccessTokenId, ShareId, ShareRole, TargetType},
};
use anyhow::{Result, ensure};
use hmac::{Hmac, Mac};
use sha2::Sha256;
use std::{collections::HashSet, ops::ControlFlow};
use zeroize::Zeroizing;

struct Job<'a> {
    body: &'a str,
    tag: [u8; 32],
    nonce: [u8; 16],
    deadline: i64,
    expiry: i64,
    count: usize,
    purpose: String,
    terms: Vec<String>,
}
fn field(text: &str, max: usize) -> Result<String> {
    ensure!(
        text.len() <= max
            && text
                .as_bytes()
                .first()
                .is_some_and(u8::is_ascii_alphanumeric)
            && !text.ends_with('_')
            && text
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"-_".contains(&b))
    );
    Ok(text.replace('_', " "))
}
impl<'a> Job<'a> {
    fn parse(link: &'a str, profile: &str, time: i64) -> Result<Self> {
        ensure!(link.len() <= 512);
        let (body, tag) = link
            .rsplit_once('.')
            .ok_or_else(|| anyhow::anyhow!("missing tag"))?;
        let [version, account, nonce, until, exp, n, purpose, queries]: [&str; 8] = body
            .split('.')
            .collect::<Vec<_>>()
            .try_into()
            .map_err(|_| anyhow::anyhow!("bad request"))?;
        ensure!(
            version == "passie:items/v1"
                && account == profile
                && account.len() <= 32
                && account
                    .as_bytes()
                    .first()
                    .is_some_and(u8::is_ascii_lowercase)
                && account
                    .bytes()
                    .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
        );
        let deadline = until.parse::<i64>()?;
        let expiry = exp.parse::<i64>()?;
        let count = n.parse::<usize>()?;
        ensure!(
            until.len() == 10
                && exp.len() == 10
                && until == deadline.to_string()
                && exp == expiry.to_string()
                && n == count.to_string()
                && (1..=25).contains(&count)
                && time > 0
                && time < deadline
                && deadline <= time + 300
                && deadline <= expiry
                && expiry <= time + 3600
        );
        let terms = queries
            .split('~')
            .map(|s| field(s, 32))
            .collect::<Result<Vec<_>>>()?;
        ensure!(terms.len() <= 5 && terms.iter().all(|t| t.len() >= 3));
        let mut job = Self {
            body,
            tag: [0; 32],
            nonce: [0; 16],
            deadline,
            expiry,
            count,
            purpose: field(purpose, 80)?,
            terms,
        };
        hex::decode_to_slice(tag, &mut job.tag)?;
        hex::decode_to_slice(nonce, &mut job.nonce)?;
        Ok(job)
    }
    fn verify(&self, key: &[u8]) -> bool {
        if key.len() != 32 {
            return false;
        }
        let mut sub = Zeroizing::new([0u8; 32]);
        if hkdf::Hkdf::<Sha256>::new(Some(&self.nonce), key)
            .expand(b"passie:items/v1", sub.as_mut())
            .is_err()
        {
            return false;
        }
        let Ok(mut mac) = Hmac::<Sha256>::new_from_slice(sub.as_ref()) else {
            return false;
        };
        mac.update(self.body.as_bytes());
        mac.verify_slice(&self.tag).is_ok()
    }
    fn live(&self) -> Result<()> {
        let t = now();
        ensure!(t < self.deadline && self.deadline <= t + 300 && self.expiry <= t + 3600);
        Ok(())
    }
    fn matches(&self, title: &str) -> bool {
        let title = title.to_ascii_lowercase();
        self.terms
            .iter()
            .any(|t| title.contains(&t.to_ascii_lowercase()))
    }
}

async fn identify<C: PassClientContext>(
    owner: &PassClient<C>,
    job: &Job<'_>,
) -> Result<(PersonalAccessTokenId, String)> {
    let (id, name) = authenticate(owner.list_personal_access_tokens().await?, job)?;
    ensure!(
        owner
            .fetch_personal_access_token_access(&id)
            .await?
            .is_empty()
    );
    job.live()?;
    Ok((id, name))
}

fn authenticate(
    agents: Vec<crate::personal_access_token::PersonalAccessToken>,
    job: &Job<'_>,
) -> Result<(PersonalAccessTokenId, String)> {
    let mut matches = Vec::new();
    for mut agent in agents {
        let key = Zeroizing::new(agent.pat_key.take().unwrap_or_default());
        if job.verify(&key) {
            ensure!(
                agent.pass_agent
                    && agent.expire_time == Some(job.expiry)
                    && valid_id(agent.pat_id.value())
                    && displayable(&agent.name)
                    && agent.name.len() <= 60
            );
            matches.push((agent.pat_id, agent.name));
        }
    }
    ensure!(matches.len() == 1);
    Ok(matches.remove(0))
}

#[derive(Clone, PartialEq)]
struct Choice {
    vault: ShareId,
    item: ItemId,
    label: String,
    modified: jiff::civil::DateTime,
}

async fn search<C: PassClientContext>(
    owner: &PassClient<C>,
    job: &Job<'_>,
    vaults: &[(String, ShareId)],
) -> Result<Vec<Choice>> {
    let mut choices = Vec::new();
    for (name, id) in vaults {
        job.live()?;
        let overflow = owner
            .list_items_until(id, |item| {
                let title = &item.content.title;
                if let ItemContent::Login(login) = &item.content.content {
                    if eligible(id, &item.share_id, &item.state)
                        && displayable(title)
                        && job.matches(title)
                        && valid_id(item.id.value())
                    {
                        let mut label = format!("Vault: {name}\nLogin: {title}");
                        if displayable(&login.username) {
                            label.push_str(&format!("\nUsername: {}", login.username));
                        }
                        choices.push(Choice {
                            vault: id.clone(),
                            item: item.id.clone(),
                            label,
                            modified: item.modify_time,
                        });
                        if choices.len() > 500 {
                            return ControlFlow::Break(());
                        }
                    }
                }
                ControlFlow::Continue(())
            })
            .await?;
        ensure!(overflow.is_none());
    }
    choices.sort_by(|a, b| a.label.cmp(&b.label));
    ensure!(choices.len() >= job.count && !choices.windows(2).any(|w| w[0].label == w[1].label));
    job.live()?;
    Ok(choices)
}

struct Access<'a> {
    parent: &'a str,
    item: Option<&'a str>,
    kind: u8,
    role: &'a str,
    share: &'a str,
    expires: Option<i64>,
}
fn exact<'a>(
    mut expected: HashSet<(&'a str, &'a str)>,
    rows: impl Iterator<Item = Access<'a>>,
    time: i64,
    expiry: i64,
) -> Result<()> {
    let mut shares = HashSet::new();
    ensure!(!expected.is_empty());
    for a in rows {
        ensure!(
            a.kind == TargetType::Item.value()
                && a.role == ShareRole::Viewer.value()
                && valid_id(a.share)
                && shares.insert(a.share)
                && a.expires.is_none_or(|t| t > time && t <= expiry)
                && a.item
                    .is_some_and(|item| expected.remove(&(a.parent, item)))
        );
    }
    ensure!(expected.is_empty());
    Ok(())
}

async fn vault_choices<C: PassClientContext>(
    owner: &PassClient<C>,
    selected: &[(String, ShareId)],
) -> Result<Vec<(String, ShareId)>> {
    let vaults = owner
        .list_vaults()
        .await?
        .into_iter()
        .filter(|v| displayable(&v.content.name) && valid_id(v.share_id.value()))
        .map(|v| (v.content.name, v.share_id))
        .collect();
    check_vaults(vaults, selected)
}

fn check_vaults(
    mut vaults: Vec<(String, ShareId)>,
    selected: &[(String, ShareId)],
) -> Result<Vec<(String, ShareId)>> {
    vaults.sort_by(|a, b| a.0.cmp(&b.0));
    ensure!(
        !vaults.is_empty() && vaults.len() <= 500 && !vaults.windows(2).any(|w| w[0].0 == w[1].0)
    );
    let mut seen = HashSet::new();
    ensure!(vaults.iter().all(|(_, id)| seen.insert(id.value())));
    ensure!(selected.iter().all(|choice| vaults.contains(choice)));
    Ok(vaults)
}

pub(super) async fn grant<C: PassClientContext>(
    owner: &PassClient<C>,
    link: &str,
    profile: &str,
    email: &str,
    host: &dyn PhonePlatform,
) -> Result<()> {
    ensure!(owner.is_user_account() && displayable(email));
    let job = Job::parse(link, profile, now())?;
    owner.clear_cache().await;
    let agent = identify(owner, &job).await?;
    let vaults = vault_choices(owner, &[]).await?;
    job.live()?;
    let selected = choose(
        &vaults,
        host.pick(
            "Search on this phone".into(),
            vaults.iter().map(|v| v.0.clone()).collect(),
        ),
    )?
    .into_iter()
    .cloned()
    .collect::<Vec<_>>();
    let rows = search(owner, &job, &selected).await?;
    let until = jiff::Timestamp::from_second(job.expiry)?;
    let picks = host.pick_items(
        format!("Account: {email}\nAgent: {}\nAgent ID (hash): {}\nPurpose: {}\nFull contents including passwords until {until}. A failed grant may delete this agent.",agent.1,&handle(agent.0.value())[..16], job.purpose),
        rows.iter().map(|v| v.label.clone()).collect(),job.count as u32,
    );
    ensure!(picks.len() == job.count);
    let chosen = choose(&rows, picks)?;
    let expected: HashSet<_> = chosen
        .iter()
        .map(|c| (c.vault.value(), c.item.value()))
        .collect();
    ensure!(expected.len() == job.count);
    job.live()?;

    ensure!(host.confirm(format!("Grant {} full logins to {} until {until}?\n{email}\n{}\nIncludes passwords. Failure may delete this agent.",job.count,agent.1,job.purpose)));
    job.live()?;
    owner.clear_cache().await;
    // search() uses the vault labels supplied by the picker. Refresh the
    // name/ID mapping as well as the selected items after biometric consent.
    vault_choices(owner, &selected).await?;
    let fresh = search(owner, &job, &selected).await?;
    ensure!(chosen.iter().all(|c| fresh.contains(c)));
    ensure!(identify(owner, &job).await? == agent);
    let id = agent.0.clone();
    // This stable agent handle is also the recovery key. Reserve before mutation.
    let topic = format!("items-{}", handle(id.value()));
    ensure!(host.reserve(topic.clone(), job.expiry));
    let result = async {
        for c in chosen.iter() {
            job.live()?;
            owner
                .grant_personal_access_token_access(
                    &id,
                    &c.vault,
                    Some(&c.item),
                    &ShareRole::Viewer,
                )
                .await?;
        }
        // A token can change or be renewed during a sequence of grants.
        // Item-level access alone cannot establish the approved expiry.
        job.live()?;
        owner.clear_cache().await;
        ensure!(authenticate(owner.list_personal_access_tokens().await?, &job)? == agent);
        let access = owner.fetch_personal_access_token_access(&id).await?;
        job.live()?;
        exact(
            expected,
            access.iter().map(|r| Access {
                parent: &r.parent_share_id,
                item: r.target_id.as_deref(),
                kind: r.target_type,
                role: &r.share_role_id,
                share: &r.share_id,
                expires: r.expire_time,
            }),
            now(),
            job.expiry,
        )
    }
    .await;
    if result.is_ok() || owner.delete_personal_access_token(&id).await.is_ok() {
        // Android marks the attempt non-pending and retains the handle
        // until expiry. The live inventory still lists a successful grant.
        host.removed(topic);
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn cli_to_phone() {
        let path = std::path::PathBuf::from(std::env::var("TEST_JOB").unwrap());
        let fixture = std::fs::read_to_string(path.join("items")).unwrap();
        let (link, hexkey) = fixture.split_once('\n').unwrap();
        let key = hex::decode(hexkey).unwrap();
        let job = Job::parse(link, "studio", now()).unwrap();
        assert!(job.verify(&key) && job.matches("BUILD login") && !job.matches("Mail"));
        assert!(!job.verify(&[0; 32]));
        assert!(Job::parse(&link.replace("Server", "xy"), "studio", now()).is_err());
        let fixture = crate::personal_access_token::PersonalAccessToken {
            pat_id: PersonalAccessTokenId::new("fixture".into()),
            name: "Fixture".to_owned(),
            pat_key: Some(key.clone()),
            pass_agent: true,
            expire_time: Some(job.expiry),
        };
        assert!(authenticate(vec![fixture.clone()], &job).is_ok());
        assert!(authenticate(vec![fixture.clone(), fixture.clone()], &job).is_err());
        for (agent, expiry) in [
            (false, Some(job.expiry)),
            (true, None),
            (true, Some(job.expiry + 1)),
        ] {
            let mut invalid = fixture.clone();
            invalid.pass_agent = agent;
            invalid.expire_time = expiry;
            assert!(authenticate(vec![invalid], &job).is_err());
        }
        assert!(
            !Job::parse(&link.replace("Server", "Other"), "studio", now())
                .unwrap()
                .verify(&key)
        );
        assert!(Job::parse(link, "personal", now()).is_err());
        assert!(Job::parse(link, "studio", job.deadline).is_err());
        assert!(Job::parse(&link.replace(".2.", ".26."), "studio", now()).is_err());
    }
    #[test]
    fn reject_renamed_replaced_missing_or_ambiguous_vaults() {
        let selected = [("Studio".to_owned(), ShareId::new("v".into()))];
        let renamed = ("Other".to_owned(), ShareId::new("v".into()));
        let replaced = ("Studio".to_owned(), ShareId::new("w".into()));
        assert!(check_vaults(selected.to_vec(), &selected).is_ok());
        for changed in [
            vec![renamed.clone()],
            vec![replaced.clone()],
            vec![selected[0].clone(), renamed],
            vec![selected[0].clone(), replaced],
            vec![],
        ] {
            assert!(check_vaults(changed, &selected).is_err());
        }
    }
    #[test]
    fn require_every_selected_item_and_nothing_more() {
        let expected = HashSet::from([("v", "one"), ("w", "two")]);
        let first = || Access {
            parent: "v",
            item: Some("one"),
            kind: TargetType::Item.value(),
            role: "3",
            share: "a",
            expires: None,
        };
        let second = || Access {
            parent: "w",
            item: Some("two"),
            share: "b",
            ..first()
        };
        assert!(exact(expected.clone(), [first(), second()].into_iter(), 1, 60).is_ok());
        assert!(exact(expected.clone(), [first()].into_iter(), 1, 60).is_err());
        assert!(
            exact(
                expected.clone(),
                [first(), second(), first()].into_iter(),
                1,
                60
            )
            .is_err()
        );
        for bad in [
            Access {
                parent: "z",
                ..first()
            },
            Access {
                item: None,
                ..first()
            },
            Access {
                item: Some("two"),
                ..first()
            },
            Access {
                role: "2",
                ..first()
            },
            Access {
                kind: TargetType::Vault.value(),
                ..first()
            },
            Access {
                expires: Some(80),
                ..first()
            },
            Access {
                share: "b",
                ..first()
            },
        ] {
            assert!(exact(expected.clone(), [bad, second()].into_iter(), 1, 60).is_err());
        }
    }
}

#[cfg(test)]
#[path = "item_cycle.rs"]
mod item_cycle;
