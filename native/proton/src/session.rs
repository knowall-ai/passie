// SPDX-License-Identifier: GPL-3.0-or-later
//! Volatile owner session. Only the native host can open sign-in URLs.
//! The caller supplies new, isolated native features for every attempt.
use crate as pass;
use anyhow::{Result, bail, ensure};
use parking_lot::Mutex;
use pass::{
    AuthEventHandler, Authenticator, ClientConfig, ClientFeatures, FirstTimeSetupKey, PassClient,
    PostLoginConfig, SessionStorage,
    auth::{AuthRuntime, NoCredentials},
};
use std::sync::Arc;
use zeroize::Zeroizing;

pub trait Browser: Send + Sync {
    // Implement with a native system browser on a device. Never send this URL through JS.
    fn open_proton(&self, private_url: &str) -> Result<()>;
}

#[derive(Default)]
struct Staging {
    closed: bool,
    bytes: Option<Zeroizing<Vec<u8>>>,
}

#[derive(Clone, Default)]
pub struct Attempt(Arc<Mutex<Staging>>);
impl Attempt {
    pub fn cancel(&self) {
        let mut stage = self.0.lock();
        stage.closed = true;
        stage.bytes = None;
    }
    fn check(&self) -> Result<()> {
        ensure!(!self.0.lock().closed, "sign-in cancelled");
        Ok(())
    }
    pub fn pending(&self) -> bool {
        self.check().is_ok()
    }
}

#[async_trait::async_trait]
impl SessionStorage for Attempt {
    async fn load(&self) -> Result<Option<Vec<u8>>> {
        let stage = self.0.lock();
        ensure!(!stage.closed, "cancelled attempt");
        Ok(stage.bytes.as_ref().map(|x| x.to_vec()))
    }
    async fn save(&self, data: &[u8]) -> Result<()> {
        let mut stage = self.0.lock();
        ensure!(!stage.closed, "cancelled attempt");
        stage.bytes = Some(Zeroizing::new(data.to_vec()));
        Ok(())
    }
    async fn exists(&self) -> bool {
        self.0.lock().bytes.is_some()
    }
    async fn delete(&self) -> Result<()> {
        self.0.lock().bytes = None;
        Ok(())
    }
}

struct Callback {
    attempt: Attempt,
    browser: Arc<dyn Browser>,
}
#[async_trait::async_trait]
impl AuthEventHandler for Callback {
    async fn on_web_login_url_generated(&self, url: &str) -> Result<()> {
        self.attempt.check()?;
        let payload = url
            .strip_prefix("https://account.proton.me/desktop/login?app=pass#payload=")
            .ok_or_else(|| anyhow::anyhow!("unexpected browser origin"))?;
        ensure!(
            !payload.is_empty()
                && payload
                    .bytes()
                    .all(|x| x.is_ascii_alphanumeric() || b"%-_.~".contains(&x)),
            "invalid sign-in URL"
        );
        self.browser
            .open_proton(url)
            .map_err(|_| anyhow::anyhow!("browser unavailable"))?;
        self.attempt.check()
    }
    async fn on_poll_progress(&self, _: u32, _: u32) -> Result<()> {
        self.attempt.check()
    }
    async fn on_web_auth_succeeded(&self) -> Result<()> {
        self.attempt.check()
    }
    async fn on_auth_success(&self, _: &str) -> Result<()> {
        self.attempt.check()
    }
    async fn on_extra_password_required(&self) -> Result<()> {
        bail!("additional unlock unsupported")
    }
    async fn on_info(&self, _: &str) -> Result<()> {
        self.attempt.check()
    }
    async fn on_warning(&self, _: &str) -> Result<()> {
        self.attempt.check()
    }
    async fn on_error(&self, _: &str) -> Result<()> {
        bail!("sign-in failed")
    }
}

// A profile can have one outstanding attempt or owner. Dropping an in-flight
// future cancels its store. A retry receives fresh state and a new browser URL.
pub struct Profile<R: AuthRuntime> {
    attempt: Attempt,
    pub(super) owner: Option<PassClient<R::Context>>,
    pub(super) expected_user: Option<String>,
}
impl<R: AuthRuntime> Drop for Profile<R> {
    fn drop(&mut self) {
        self.attempt.cancel()
    }
}

struct Rollback(Option<Attempt>);
impl Drop for Rollback {
    fn drop(&mut self) {
        if let Some(a) = &self.0 {
            a.cancel()
        }
    }
}

impl<R: AuthRuntime> Profile<R> {
    pub fn new(expected_user: Option<String>) -> Self {
        Self {
            attempt: Attempt::default(),
            owner: None,
            expected_user,
        }
    }
    pub fn authenticated(&self) -> bool {
        self.owner
            .as_ref()
            .is_some_and(|user| user.is_user_account())
            && self.attempt.pending()
    }
    pub async fn visible_agents(&self) -> Result<usize> {
        ensure!(self.authenticated(), "sign in first");
        let user = self
            .owner
            .as_ref()
            .ok_or_else(|| anyhow::anyhow!("missing owner"))?;
        let list = user
            .list_personal_access_token_summaries()
            .await
            .map_err(|_| anyhow::anyhow!("agent listing unavailable"))?;
        self.attempt.check()?;
        Ok(list.into_iter().filter(|item| item.pass_agent).count())
    }
    pub async fn disconnect(&mut self) {
        self.attempt.cancel();
        if let Some(user) = self.owner.take() {
            let _ = user.logout().await;
        }
    }
    pub fn begin(&mut self) -> Result<Attempt> {
        ensure!(self.owner.is_none(), "disconnect first");
        self.attempt.cancel();
        self.attempt = Attempt::default();
        Ok(self.attempt.clone())
    }
    pub async fn login(
        &mut self,
        token: Attempt,
        runtime: R,
        features: Arc<dyn ClientFeatures>,
        browser: Arc<dyn Browser>,
    ) -> Result<()> {
        ensure!(
            Arc::ptr_eq(&token.0, &self.attempt.0) && self.owner.is_none(),
            "wrong profile or attempt"
        );
        token.check()?;
        let mut cleanup = Rollback(Some(token.clone()));
        let config = ClientConfig::new("volatile".into(), "Passie")?.with_post_login_config(
            PostLoginConfig {
                create_default_vault: false,
                ..Default::default()
            },
        );
        let sdk = config.sdk()?;
        let callbacks = Callback {
            attempt: token.clone(),
            browser,
        };
        let auth = Authenticator::new(
            features.get_local_key_provider().await?,
            Arc::new(token.clone()),
            Arc::new(callbacks),
            Arc::new(NoCredentials),
            config,
            sdk,
            runtime,
        );
        let (client, store) = auth
            .create_client()
            .await
            .map_err(|_| anyhow::anyhow!("initialisation failed"))?;
        token.check()?;
        let (user, passphrase) = match auth.login_web(client.clone(), features, store).await {
            Ok(ok) => ok,
            Err(_error) => {
                token.cancel();
                if let Some(session) = client.get_session(()).await {
                    if session.is_authenticated().await {
                        session.logout().await;
                    }
                }
                bail!("browser sign-in failed");
            }
        };
        let first = FirstTimeSetupKey::Passphrase(passphrase);
        let finish = async {
            token.check()?;
            ensure!(user.is_user_account(), "owner required");
            let account = user.get_user_info_user().await?;
            ensure!(
                !account.id.is_empty()
                    && self
                        .expected_user
                        .as_ref()
                        .is_none_or(|id| id == &account.id),
                "wrong account"
            );
            token.check()?;
            auth.complete_login(&user, first).await?;
            token.check()?;
            // Setup saves passphrases. Check the supplied unlock actually opens
            // at least one owner key before exposing even a redacted status.
            ensure!(!user.get_user_keys().await?.is_empty(), "no owner keys");
            token.check()?;
            Ok::<_, anyhow::Error>(account.id)
        }
        .await;

        let Ok(user_id) = finish else {
            token.cancel();
            let _ = user.logout().await;
            bail!("owner setup failed");
        };
        // An opaque account ID stays native. Credential objects never cross into JS.
        self.expected_user = Some(user_id);
        self.owner = Some(user);
        cleanup.0 = None;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    struct NoOpen;
    impl Browser for NoOpen {
        fn open_proton(&self, _: &str) -> Result<()> {
            panic!("invalid origin passed to browser")
        }
    }
    #[tokio::test]
    async fn unexpected_browser_destinations_rejected() {
        let cb = Callback {
            attempt: Attempt::default(),
            browser: Arc::new(NoOpen),
        };
        for url in [
            "https://example.invalid/desktop/login?app=pass#payload=s",
            "passie:request/fake",
            "https://account.proton.me/desktop/login?app=pass#payload=s#other",
        ] {
            assert!(cb.on_web_login_url_generated(url).await.is_err());
        }
    }
    #[tokio::test]
    async fn dropped_profile_refuses_late_write() {
        let mut profile = Profile::<crate::auth::TokioRuntime>::new(None);
        let attempt = profile.begin().unwrap();
        attempt.save(b"synthetic").await.unwrap();
        drop(profile);
        assert!(!attempt.exists().await);
        assert!(attempt.save(b"stale").await.is_err());
    }
}
