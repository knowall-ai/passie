// SPDX-License-Identifier: GPL-3.0-or-later
use super::{issuer::now, phone::PhonePlatform, wire::Discovery};
use crate::{
    PassClient, PassClientContext,
    domain::{ItemContent, ItemState, ShareId},
};
use anyhow::{Result, ensure};
use std::{collections::HashSet, ops::ControlFlow};
use zeroize::Zeroizing;

// Only construct these fields. Never flatten an Item or look up a field by
// name, since a custom hidden field could also be named "username".
#[derive(serde::Serialize)]
struct Row {
    vault: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    label: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    username: Option<String>,
}
pub(super) fn displayable(value: &str) -> bool {
    static UNSAFE: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(|| {
        regex::Regex::new(r"[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]").expect("constant Unicode classes")
    });
    !value.trim().is_empty() && value.len() <= 180 && !UNSAFE.is_match(value)
}
impl Row {
    fn display(&self) -> String {
        let mut text = format!("Vault: {}", self.vault);
        if let Some(label) = &self.label {
            text.push_str(&format!("\nLabel: {label}"));
        }
        if let Some(name) = &self.username {
            text.push_str(&format!("\nUsername: {name}"));
        }
        text
    }
}
impl Discovery {
    fn matches(&self, value: &str) -> bool {
        let lower = value.to_ascii_lowercase();
        self.terms.is_empty() || self.terms.iter().any(|term| lower.contains(term))
    }
    fn item(&self, vault: &str, title: &str, content: &ItemContent) -> Option<Row> {
        if self.mode == "vaults" || !displayable(title) || !self.matches(title) {
            return None;
        }
        let username = match content {
            ItemContent::Login(login)
                if self.mode == "usernames" && displayable(&login.username) =>
            {
                Some(login.username.clone())
            }
            _ => None,
        };
        Some(Row {
            vault: vault.to_owned(),
            label: Some(title.to_owned()),
            username,
        })
    }
    fn reply(
        &self,
        rows: &[Row],
        selected: Vec<u32>,
        email: &str,
        host: &dyn PhonePlatform,
    ) -> Result<String> {
        let chosen = choose(rows, selected)?;
        let body = Zeroizing::new(serde_json::to_string(&chosen)?);
        ensure!(body.len() <= 2000 && now() < self.channel.deadline);
        let names = chosen.iter().filter(|row| row.username.is_some()).count();
        ensure!(host.confirm(format!("{}\nShare {} selected results including {} usernames with requester labelled {}?\n{}\nOne time only. No password access.",email,chosen.len(),names,self.channel.agent,self.channel.purpose)));
        ensure!(now() < self.channel.deadline);
        let encrypted = self.channel.encrypt(&body)?;
        ensure!(host.consume(self.channel.topic.clone(), self.channel.deadline));
        Ok(encrypted)
    }
}
pub(super) fn choose<T>(rows: &[T], indices: Vec<u32>) -> Result<Vec<&T>> {
    ensure!(!indices.is_empty() && indices.len() <= 25);
    let mut seen = HashSet::new();
    indices
        .into_iter()
        .map(|i| {
            ensure!(seen.insert(i));
            rows.get(i as usize)
                .ok_or_else(|| anyhow::anyhow!("invalid selection"))
        })
        .collect()
}

// Bound provider waits inside the native owner lock. Timing out only the
// JavaScript caller would leave subsequent owner actions permanently blocked.
pub(super) async fn fetch<T>(deadline: i64, operation: impl Future<Output = T>) -> Result<T> {
    let remaining = deadline.saturating_sub(now());
    ensure!(remaining > 0);
    let limit = std::time::Duration::from_secs(remaining.min(30) as u64);
    let result = tokio::time::timeout(limit, operation).await?;
    ensure!(now() < deadline);
    Ok(result)
}

pub(super) async fn select<C: PassClientContext>(
    owner: &PassClient<C>,
    req: &Discovery,
    email: &str,
    host: &dyn PhonePlatform,
) -> Result<String> {
    ensure!(owner.is_user_account());
    let vaults = fetch(req.channel.deadline, async {
        owner.clear_cache().await;
        owner.list_vaults().await
    })
    .await??
    .into_iter()
    .map(|v| (v.content.name, v.share_id))
    .collect();
    let selected = pick_vaults(req, vaults, host)?;
    let mut rows = Vec::new();
    if req.mode == "vaults" {
        for (vault, _) in selected {
            rows.push(Row {
                vault,
                label: None,
                username: None,
            });
        }
        return req.reply(&rows, (0..rows.len() as u32).collect(), email, host);
    }
    for (vault, id) in selected {
        ensure!(now() < req.channel.deadline);
        let overflow = fetch(
            req.channel.deadline,
            owner.list_items_until(&id, |item| {
                if eligible(&id, &item.share_id, &item.state) {
                    if let Some(row) = req.item(&vault, &item.content.title, &item.content.content)
                    {
                        rows.push(row);
                        if rows.len() > 500 {
                            return ControlFlow::Break(());
                        }
                    }
                }
                ControlFlow::Continue(())
            }),
        )
        .await??;
        ensure!(overflow.is_none());
    }
    pick_rows(req, &rows, email, host)
}

pub(super) fn eligible(vault: &ShareId, item_vault: &ShareId, state: &ItemState) -> bool {
    matches!(state, ItemState::Active) && item_vault == vault
}
fn pick_vaults(
    req: &Discovery,
    mut vaults: Vec<(String, ShareId)>,
    host: &dyn PhonePlatform,
) -> Result<Vec<(String, ShareId)>> {
    vaults.retain(|(name, _)| displayable(name) && (req.mode != "vaults" || req.matches(name)));
    vaults.sort_by(|a, b| a.0.cmp(&b.0));
    ensure!(!vaults.is_empty() && vaults.len() <= 500 && now() < req.channel.deadline);
    ensure!(!vaults.windows(2).any(|v| v[0].0 == v[1].0));
    let options = vaults.iter().map(|v| v.0.clone()).collect();
    let title = if req.mode == "vaults" {
        "Select vault names to share"
    } else {
        "Select vaults to search on this phone"
    };
    Ok(choose(&vaults, host.pick(title.into(), options))?
        .into_iter()
        .cloned()
        .collect())
}
fn pick_rows(
    req: &Discovery,
    rows: &[Row],
    email: &str,
    host: &dyn PhonePlatform,
) -> Result<String> {
    ensure!(!rows.is_empty() && now() < req.channel.deadline);
    let picked = host.pick(
        "Select exactly what to share".into(),
        rows.iter().map(Row::display).collect(),
    );
    req.reply(rows, picked, email, host)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::LoginItem;
    use std::{
        fs,
        path::PathBuf,
        sync::atomic::{AtomicBool, Ordering},
    };

    #[tokio::test]
    async fn stalled_discovery_drops_owner_lock_and_rejects_expired_work() {
        let owner = parking_lot::Mutex::new(());
        let stalled = async {
            let _lock = owner.lock();
            std::future::pending::<()>().await
        };
        assert!(fetch(now() + 1, stalled).await.is_err());
        assert!(owner.try_lock().is_some());
        assert!(
            fetch(now(), async { panic!("expired request started") })
                .await
                .is_err()
        );
        assert_eq!(fetch(now() + 60, async { 42 }).await.unwrap(), 42);
    }

    struct Screen {
        consumed: AtomicBool,
        allow: bool,
    }
    impl PhonePlatform for Screen {
        fn open_login(&self, _: String) -> bool {
            panic!()
        }
        fn pick(&self, title: String, options: Vec<String>) -> Vec<u32> {
            if title == "Select vault names to share" {
                assert_eq!(options, ["Studio"]);
                return vec![0];
            }
            if title == "Select vaults to search on this phone" {
                assert_eq!(options, ["Other", "Studio"]);
                return vec![1];
            }
            assert_eq!(options.len(), 3);
            assert!(options[1].contains("Server café"));
            assert!(!options.iter().any(|v| v.contains("excluded")));
            vec![0, 1]
        }
        fn pick_items(&self, _: String, _: Vec<String>, _: u32) -> Vec<u32> {
            panic!("discovery must never grant access")
        }
        fn consume(&self, _: String, _: i64) -> bool {
            !self.consumed.swap(true, Ordering::SeqCst)
        }
        fn confirm(&self, _: String) -> bool {
            self.allow
        }
        fn reserve(&self, _: String, _: i64) -> bool {
            panic!("discovery must never reserve tokens")
        }
        fn created(&self, _: String, _: String) -> bool {
            panic!()
        }
        fn removed(&self, _: String) {
            panic!()
        }
    }

    #[test]
    fn filter_matches_cli() {
        for v in [
            "test\u{ad}",
            "test\u{61c}",
            "test\u{e0061}",
            "test\n",
            "test\u{2028}",
        ] {
            assert!(!displayable(v));
        }
        assert!(displayable("café"));
    }

    #[test]
    fn only_selected_fields_reach_cli() {
        let dir = PathBuf::from(std::env::var("TEST_JOB").unwrap());
        let login = ItemContent::Login(LoginItem {
            username: "fixture-user".into(),
            email: "unselected@example.invalid".into(),
            password: "excluded".into(),
            totp_uri: "excluded".into(),
            urls: vec!["excluded".into()],
            passkeys: vec![],
            autofill_urls: vec![],
        });
        for mode in ["vaults", "labels", "usernames"] {
            let input = fs::read_to_string(dir.join(mode)).unwrap();
            let (link, code) = input.split_once('\n').unwrap();
            let read =
                |link: &str, profile: &str, t| Discovery::read(link, profile, code.into(), t);
            assert!(read(link, "other", now()).is_err());
            assert!(read(link, "studio", now() + 301).is_err());
            assert!(read(&link.replace(mode, "passwords"), "studio", now()).is_err());
            assert!(super::super::wire::Request::read(link, "studio", code.into(), now()).is_err());
            let req = read(link, "studio", now()).unwrap();
            assert!(req.item("Studio", "excluded", &login).is_none());
            let rows = if mode == "vaults" {
                assert!(req.item("Studio", "Build", &login).is_none());
                vec![Row {
                    vault: "Studio".into(),
                    label: None,
                    username: None,
                }]
            } else {
                vec![
                    req.item("Studio", "Build", &login).unwrap(),
                    req.item("Studio", "Server café", &login).unwrap(),
                    req.item("Studio", "Server private", &login).unwrap(),
                ]
            };
            let selected = if mode == "vaults" {
                vec![0]
            } else {
                vec![0, 1]
            };
            let mut host = Screen {
                consumed: AtomicBool::new(false),
                allow: false,
            };
            let email = "owner@example.invalid";
            assert!(req.reply(&rows, selected.clone(), email, &host).is_err());
            host.allow = true;
            assert!(req.reply(&rows, vec![], email, &host).is_err());
            assert!(req.reply(&rows, vec![0, 0], email, &host).is_err());
            assert!(req.reply(&rows, vec![999], email, &host).is_err());
            let id = ShareId::new("chosen".into());
            let other = ShareId::new("other".into());
            assert!(eligible(&id, &id, &ItemState::Active));
            assert!(!eligible(&id, &other, &ItemState::Active));
            assert!(!eligible(&id, &id, &ItemState::Trashed));
            let vaults = vec![
                ("Studio".to_string(), id.clone()),
                ("Other".to_string(), other),
            ];
            let picked = pick_vaults(&req, vaults, &host).unwrap();
            assert_eq!(picked, vec![("Studio".to_string(), id.clone())]);
            let many = (0..501)
                .map(|i| (format!("Studio {i}"), id.clone()))
                .collect();
            assert!(pick_vaults(&req, many, &host).is_err());
            let reply = if mode == "vaults" {
                req.reply(&rows, selected.clone(), email, &host).unwrap()
            } else {
                pick_rows(&req, &rows, email, &host).unwrap()
            };
            fs::write(dir.join(format!("{mode}.response")), reply).unwrap();
            assert!(req.reply(&rows, selected, email, &host).is_err());
        }
    }
}
