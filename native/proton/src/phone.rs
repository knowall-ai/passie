// SPDX-License-Identifier: GPL-3.0-or-later
//! Opt-in native adapter. Only encrypted replies and redacted UI models leave the native host.
use super::{
    client_features::VolatileFeatures,
    issuer::*,
    session::{Browser, Profile},
    wire::Request,
};
use crate::auth::TokioRuntime;
use crate::domain::PersonalAccessTokenId;
use anyhow::{Result, ensure};
use parking_lot::Mutex;
use serde_json::{Value, json};
use std::{sync::Arc, time::Duration};

#[uniffi::export(callback_interface)]
pub trait PhonePlatform: Send + Sync {
    fn open_login(&self, url: String) -> bool;
    fn confirm(&self, description: String) -> bool;
    fn pick(&self, title: String, options: Vec<String>) -> Vec<u32>;
    fn pick_items(&self, details: String, options: Vec<String>, count: u32) -> Vec<u32>;
    fn consume(&self, topic: String, expiry: i64) -> bool;
    fn reserve(&self, topic: String, expiry: i64) -> bool;
    fn created(&self, topic: String, id: String) -> bool;
    fn removed(&self, topic: String);
}
struct Host(Box<dyn PhonePlatform>);
impl Browser for Host {
    fn open_proton(&self, url: &str) -> Result<()> {
        ensure!(self.0.open_login(url.to_string()));
        Ok(())
    }
}
impl Journal for Host {
    fn reserve(&self, t: &str, e: i64) -> bool {
        self.0.reserve(t.into(), e)
    }
    fn created(&self, t: &str, id: &str) -> bool {
        self.0.created(t.into(), id.into())
    }
    fn removed(&self, t: &str) {
        self.0.removed(t.into());
    }
}

#[derive(uniffi::Object)]
pub struct PhoneOwner {
    runtime: tokio::runtime::Runtime,
    profile: String,
    session: Mutex<Profile<TokioRuntime>>,
    host: Arc<Host>,
}

fn output(result: Result<Value>) -> String {
    result.map_or_else(|_| r#"{"ok":false}"#.to_string(), |v| v.to_string())
}
#[uniffi::export]
impl PhoneOwner {
    #[uniffi::constructor]
    pub fn new(profile: String, platform: Box<dyn PhonePlatform>) -> Arc<Self> {
        Arc::new(Self {
            profile,
            runtime: tokio::runtime::Builder::new_multi_thread()
                .worker_threads(2)
                .enable_all()
                .build()
                .expect("runtime"),
            session: Mutex::new(Profile::new(None)),
            host: Arc::new(Host(platform)),
        })
    }
    // These synchronous native methods must run on a single background queue.
    pub fn connect(&self) -> String {
        output(self.runtime.block_on(async {
            let mut session = self.session.lock();
            let attempt = session.begin()?;
            let features = VolatileFeatures::new(crate::domain::crypto::generate_encryption_key());
            let login = session.login(
                attempt,
                TokioRuntime::default(),
                Arc::new(features),
                self.host.clone(),
            );
            tokio::time::timeout(Duration::from_secs(180), login).await??;
            let check = async {
                let user = session.owner.as_ref().unwrap().get_user_info_user().await?;
                ensure!(session.expected_user.as_ref() == Some(&user.id));
                ensure!(self.host.0.confirm(format!(
                    "Link {} to Passie profile {}?",
                    user.email, self.profile
                )));
                Ok(json!({"ok":true,"email":user.email,"owner":handle(&user.id)}))
            }
            .await;
            if check.is_err() {
                session.disconnect().await;
            }
            check
        }))
    }
    pub fn inventory(&self) -> String {
        output(self.runtime.block_on(async {
            let session = self.session.lock();
            ensure!(session.authenticated());
            let owner = session.owner.as_ref().unwrap();
            let agents = owner.list_personal_access_token_summaries().await?;
            let items = agents
                .iter()
                .filter(|a| a.pass_agent)
                .map(|a| {
                    json!({
                        "handle":handle(&a.id),"label":a.name,"expires":a.expire_time
                    })
                })
                .collect::<Vec<_>>();
            Ok(json!({"ok":true,"agents":items}))
        }))
    }
    // The Expo module serialises owner actions off the UI thread, including
    // disconnect and teardown. Android callbacks signal a bounded wait and
    // never re-enter this lock. Pin the owner across selection and mutation.
    pub fn items(&self, link: String) -> String {
        output(self.runtime.block_on(async {
            let session = self.session.lock();
            ensure!(session.authenticated());
            let owner = session.owner.as_ref().unwrap();
            let user = owner.get_user_info_user().await?;
            ensure!(session.expected_user.as_ref() == Some(&user.id));
            super::items::grant(owner, &link, &self.profile, &user.email, self.host.0.as_ref()).await?;
            Ok(json!({"ok":true}))
        }))
    }
    pub fn discover(&self, link: String, code: String) -> String {
        output(self.runtime.block_on(async {
            let request = super::wire::Discovery::read(&link, &self.profile, code, now())?;
            let session = self.session.lock();
            ensure!(session.authenticated());
            let owner = session.owner.as_ref().unwrap();
            let user = super::discovery::fetch(
                request.channel.deadline,
                owner.get_user_info_user(),
            ).await??;
            ensure!(session.expected_user.as_ref() == Some(&user.id));
            let body = super::discovery::select(owner, &request, &user.email, self.host.0.as_ref())
                .await?;
            Ok(json!({"ok":true,"topic":request.channel.topic,"body":body}))
        }))
    }
    pub fn approve(&self, link: String, code: String) -> String {
        output(self.runtime.block_on(async {
            let req = Request::read(&link, &self.profile, code, now())?;
            let session = self.session.lock();
            ensure!(session.authenticated());
            let owner = session.owner.as_ref().unwrap();
            let user = owner.get_user_info_user().await?;
            ensure!(session.expected_user.as_ref() == Some(&user.id));
            let vault = resolve(owner, &req.vault).await?;
            ensure!(self.host.0.confirm(format!(
                "{}\nViewer · 1 hour · all items in {}\nRequester label: {}\n{}",
                user.email, req.vault, req.agent, req.purpose
            )));
            let envelope = issue(owner, &req, &vault, self.host.as_ref()).await?;
            Ok(json!({"ok":true,"topic":&req.topic,"body":envelope}))
        }))
    }
    pub fn revoke(&self, reference: String) -> String {
        output(self.runtime.block_on(async {
            let session = self.session.lock();
            ensure!(session.authenticated());
            let owner = session.owner.as_ref().unwrap();
            let agents = owner.list_personal_access_token_summaries().await?;
            let item = agents
                .into_iter()
                .find(|a| a.pass_agent && handle(&a.id) == reference)
                .ok_or_else(|| anyhow::anyhow!("unknown agent"))?;
            ensure!(
                valid_id(&item.id)
                    && self.host.0.confirm(format!(
                        "Delete agent {} from profile {}?",
                        item.name, self.profile
                    ))
            );
            owner
                .delete_personal_access_token(&PersonalAccessTokenId::new(item.id))
                .await?;
            Ok(json!({"ok":true}))
        }))
    }
    pub fn disconnect(&self) {
        self.runtime.block_on(async {
            self.session.lock().disconnect().await;
        });
    }
}
