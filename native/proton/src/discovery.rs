// SPDX-License-Identifier: GPL-3.0-or-later
use super::{issuer::now, phone::PhonePlatform, wire::Discovery};
use crate::{
    PassClient, PassClientContext,
    domain::{ItemContent, ItemState},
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
fn displayable(value: &str) -> bool {
    !value.trim().is_empty() && value.len()<=180 && value.chars().all(|c| !c.is_control() &&
      !matches!(c,'\u{2028}'..='\u{202e}'|'\u{200b}'..='\u{200f}'|'\u{2060}'..='\u{206f}'|'\u{feff}'))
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
fn choose<T>(rows: &[T], indices: Vec<u32>) -> Result<Vec<&T>> {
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

pub(super) async fn select<C: PassClientContext>(
    owner: &PassClient<C>,
    req: &Discovery,
    email: &str,
    host: &dyn PhonePlatform,
) -> Result<String> {
    ensure!(owner.is_user_account());
    owner.clear_cache().await;
    let mut vaults = owner.list_vaults().await?;
    vaults.retain(|v| {
        displayable(&v.content.name) && (req.mode != "vaults" || req.matches(&v.content.name))
    });
    vaults.sort_by(|a, b| a.content.name.cmp(&b.content.name));
    ensure!(!vaults.is_empty() && vaults.len() <= 500 && now() < req.channel.deadline);
    ensure!(
        !vaults
            .windows(2)
            .any(|v| v[0].content.name == v[1].content.name)
    );
    let options = vaults.iter().map(|v| v.content.name.clone()).collect();
    let title = if req.mode == "vaults" {
        "Select vault names to share"
    } else {
        "Select vaults to search on this phone"
    };
    let picked = host.pick(title.into(), options);
    if req.mode == "vaults" {
        let rows: Vec<_> = vaults
            .into_iter()
            .map(|v| Row {
                vault: v.content.name,
                label: None,
                username: None,
            })
            .collect();
        return req.reply(&rows, picked, email, host);
    }
    let mut rows = Vec::new();
    for vault in choose(&vaults, picked)? {
        ensure!(now() < req.channel.deadline);
        let overflow = owner
            .list_items_until(&vault.share_id, |item| {
                if matches!(item.state, ItemState::Active) && item.share_id == vault.share_id {
                    if let Some(row) = req.item(
                        &vault.content.name,
                        &item.content.title,
                        &item.content.content,
                    ) {
                        rows.push(row);
                        if rows.len() > 500 {
                            return ControlFlow::Break(());
                        }
                    }
                }
                ControlFlow::Continue(())
            })
            .await?;
        ensure!(overflow.is_none());
    }
    ensure!(!rows.is_empty() && now() < req.channel.deadline);
    let picked = host.pick(
        "Select exactly what to share".into(),
        rows.iter().map(Row::display).collect(),
    );
    req.reply(&rows, picked, email, host)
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

    struct Screen {
        consumed: AtomicBool,
        allow: bool,
    }
    impl PhonePlatform for Screen {
        fn open_login(&self, _: String) -> bool {
            panic!()
        }
        fn pick(&self, _: String, _: Vec<String>) -> Vec<u32> {
            panic!()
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
                    req.item("Studio", "Server", &login).unwrap(),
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
            let reply = req.reply(&rows, selected.clone(), email, &host).unwrap();
            fs::write(dir.join(format!("{mode}.response")), reply).unwrap();
            assert!(req.reply(&rows, selected, email, &host).is_err());
        }
    }
}
