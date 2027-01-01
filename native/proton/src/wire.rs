// SPDX-License-Identifier: GPL-3.0-or-later
//! Independent native validation of the existing grant/v1 format.
use anyhow::{Result, ensure};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD as B64};
use crypto_box::{
    PublicKey, SalsaBox, SecretKey,
    aead::{Aead, AeadCore, OsRng},
};
use ed25519_dalek::{Signature, VerifyingKey};
use sha2::{Digest, Sha512};
use zeroize::Zeroizing;

pub(super) struct Request {
    pub topic: String,
    pub deadline: i64,
    pub agent: String,
    pub vault: String,
    pub purpose: String,
    key: [u8; 32],
    challenge: Zeroizing<String>,
}
fn bytes<const N: usize>(s: &str) -> Result<[u8; N]> {
    B64.decode(s)?
        .try_into()
        .map_err(|_| anyhow::anyhow!("invalid length"))
}
fn label(s: &str, purpose: bool) -> Result<String> {
    let label = String::from_utf8(B64.decode(s)?)?;
    ensure!(
        label.len() <= if purpose { 140 } else { 80 }
            && label.trim() == label
            && label
                .as_bytes()
                .first()
                .is_some_and(u8::is_ascii_alphanumeric)
    );
    let mut run = 0;
    for c in label.bytes() {
        if c.is_ascii_alphanumeric() || b"_-".contains(&c) {
            run += 1;
            ensure!(run < 40);
        } else {
            run = 0;
            ensure!(b". ".contains(&c) || (purpose && b",'()!?/".contains(&c)));
        }
    }
    Ok(label)
}

impl Request {
    pub fn read(link: &str, profile: &str, challenge: String, now: i64) -> Result<Self> {
        let challenge = Zeroizing::new(challenge);
        ensure!(link.len() <= 1024 && link.is_ascii() && challenge.len() == 22);
        let fields: Vec<_> = link
            .strip_prefix("passie:grant/v1.")
            .ok_or_else(|| anyhow::anyhow!("wrong protocol"))?
            .split('.')
            .collect();
        let [
            account,
            sender,
            dest,
            id,
            until,
            "viewer",
            "60",
            agent,
            vault,
            purpose,
            sig,
        ] = fields[..]
        else {
            anyhow::bail!("wrong scope")
        };
        ensure!(
            account == profile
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
        ensure!(
            until.len() == 10
                && deadline.to_string() == until
                && now < deadline
                && deadline - now <= 300
        );
        let sender_key = VerifyingKey::from_bytes(&bytes(sender)?)?;
        sender_key.verify_strict(
            link.rsplit_once('.').unwrap().0.as_bytes(),
            &Signature::from_bytes(&bytes(sig)?),
        )?;
        bytes::<16>(&challenge)?;
        let hash = Sha512::new()
            .chain_update(b"passie:grant/code.")
            .chain_update(sender)
            .chain_update(b".")
            .chain_update(challenge.as_bytes())
            .finalize();
        ensure!(bytes::<16>(id)? == hash[..16]);
        Ok(Self {
            topic: B64.encode(&Sha512::digest(link.as_bytes())[..32]),
            deadline,
            key: bytes(dest)?,
            challenge,
            agent: label(agent, false)?,
            vault: label(vault, false)?,
            purpose: label(purpose, true)?,
        })
    }
    pub fn seal(&self, token: &str) -> Result<String> {
        let (part, key) = token
            .split_once("::")
            .ok_or_else(|| anyhow::anyhow!("missing key"))?;
        ensure!(
            token.len() <= 1800 && part.starts_with("pst_") && part.len() >= 14 && key.len() >= 10
        );
        ensure!([part, key].iter().all(|s| {
            s.bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"+_=/-".contains(&b))
        }));
        let sender = SecretKey::generate(&mut OsRng);
        ensure!(x25519_dalek::x25519(sender.to_bytes(), self.key) != [0; 32]);
        let channel = SalsaBox::new(&PublicKey::from(self.key), &sender);
        let nonce = SalsaBox::generate_nonce(&mut OsRng);
        let plain = Zeroizing::new(format!("{}.{}.{}", self.topic, *self.challenge, token));
        let encrypted = channel
            .encrypt(&nonce, plain.as_bytes())
            .map_err(|_| anyhow::anyhow!("reply unavailable"))?;
        Ok(format!(
            "{}.{}.{}",
            B64.encode(sender.public_key().as_bytes()),
            B64.encode(nonce),
            B64.encode(encrypted)
        ))
    }
}
