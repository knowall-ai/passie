// SPDX-License-Identifier: GPL-3.0-or-later
//! Only compiled in the upstream test harness. TestClient always targets loopback.
use super::session::*;
use crate::test_tools::{client_features::TestClientFeatures, *};
use crate::{
    ClientConfig, LocalKeyProvider, PassSessionStore, SessionStorage,
    auth::{AuthRuntime, TokioExecutor, runtime::ClientWithStore, tokio_runtime::TokioTime},
};
use anyhow::{Result, ensure};
use base64::{Engine, engine::general_purpose::STANDARD};
use muon::{common::sdk::Sdk, env::Environment};
use muon_test::server::{TestClient, TestContext};
use parking_lot::{Mutex, RwLock};
use serde_json::json;
use std::sync::Arc;

#[derive(Clone)]
struct Mock(TestClient<()>, TokioTime);
impl AuthRuntime for Mock {
    type Context = TestContext<()>;
    type Time = TokioTime;
    fn time(&self) -> &TokioTime {
        &self.1
    }
    async fn create_client(
        &self,
        keys: Arc<dyn LocalKeyProvider>,
        storage: Arc<dyn SessionStorage>,
        config: &ClientConfig,
        _: &Sdk,
    ) -> Result<ClientWithStore<Self::Context>> {
        ensure!(
            config.child_client_id() == "external-pass-passie"
                && !config.post_login_config.create_default_vault
        );
        // Only the browser URL template uses the standard account host. The
        // actual transport is the injected local muon-test server.
        let store = PassSessionStore::new(
            Environment::new_prod(),
            storage,
            keys,
            Arc::new(TokioExecutor),
        );
        Ok((self.0.clone(), Arc::new(RwLock::new(store))))
    }
}
#[derive(Default)]
struct SyntheticBrowser {
    fixture: zeroize::Zeroizing<String>,
    response: Arc<Mutex<String>>,
    cancel: Option<Attempt>,
}
impl Browser for SyntheticBrowser {
    fn open_proton(&self, url: &str) -> Result<()> {
        use aes::Aes256;
        use aes_gcm::{
            AesGcm, KeyInit,
            aead::{Aead, consts::U16},
        };
        let fragment = url
            .strip_prefix("https://account.proton.me/desktop/login?app=pass#payload=")
            .unwrap();
        let payload = urlencoding::decode(fragment)?;
        let parts: Vec<_> = payload.split(':').collect();
        ensure!(
            parts.len() == 4
                && parts[0] == "0"
                && parts[1] == "LOCAL"
                && parts[3] == "external-pass-passie"
        );
        if let Some(cancel) = &self.cancel {
            cancel.cancel();
            return Ok(());
        }
        // A local fixture acting as the other end of this fresh mock session.
        let cipher = AesGcm::<Aes256, U16>::new_from_slice(&STANDARD.decode(parts[2])?).unwrap();
        let mut envelope = crate::domain::crypto::random_bytes(16);
        let encrypted = cipher
            .encrypt(
                envelope.as_slice().try_into().unwrap(),
                serde_json::to_vec(&json!({"keyPassword":self.fixture.as_str()}))?.as_slice(),
            )
            .unwrap();
        envelope.extend_from_slice(&encrypted);
        *self.response.lock() = STANDARD.encode(envelope);
        Ok(())
    }
}
async fn setup_auth(server: muon_test::Server) -> (Mock, ProtonAPI, Arc<SyntheticBrowser>) {
    let config = ClientConfig::new("volatile".into(), "Passie").unwrap();
    let (raw, api) = server.client_for::<()>(muon::App::new(config.app_header()).unwrap());
    // Use only the public synthetic account shipped by Proton with these tests.
    use crate::domain::{AccountCrypto, KeySalt};
    let keys = crate::pgp::ProtonAccountCrypto
        .generate_passphrases(
            vec![KeySalt {
                id: TEST_SALT_ID.to_owned(),
                key_salt: Some(TEST_SALT_VALUE.to_owned()),
            }],
            TEST_PASSPHRASE,
        )
        .await
        .unwrap();
    let fixture = std::str::from_utf8(keys.get(TEST_SALT_ID).unwrap().as_ref())
        .unwrap()
        .to_owned();
    let browser = Arc::new(SyntheticBrowser {
        fixture: zeroize::Zeroizing::new(fixture),
        ..Default::default()
    });
    let response = browser.response.clone();
    const SID: &str = "00000000-0000-4000-8000-000000000001";
    const UID: &str = "00000000-0000-4000-8000-000000000002";
    const ACCESS: &str = "00000000-0000-4000-8000-000000000003";
    const REFRESH: &str = "00000000-0000-4000-8000-000000000004";
    api.new_session(SID, Some(UID), ACCESS, REFRESH)
        .await
        .unwrap();
    // Each muon-test handler is consumed once. login_web, identity check and setup each load the user.
    for _ in 0..3 {
        setup(&api);
    }
    setup_user_access(&api, PlanType::Free);
    api.handler("/account/v4/personal-access-token", |_| {
        success(
            json!({"PersonalAccessTokens":{"PersonalAccessTokens":[],"Total":0,"LastToken":null}}),
        )
    });
    // A cancelled attempt consumes a fork, retry starts another.
    for _ in 0..2 {
        api.handler("/auth/sessions/forks", |_| {
            success(json!({"Selector":"local","UserCode":"LOCAL"}))
        });
    }
    api.handler("/auth/sessions/forks/local", move |_|success(json!({
         "UserID":UID,"UID":SID,"AccessToken":ACCESS,"RefreshToken":REFRESH,"Scopes":["full","loggedin"],"Payload":response.lock().clone()
    })));
    (Mock(raw, TokioTime::default()), api, browser)
}
fn features() -> Arc<TestClientFeatures> {
    Arc::new(TestClientFeatures::new(
        crate::domain::crypto::generate_encryption_key(),
    ))
}

#[muon_test::test]
async fn owner_login_and_disconnect(server: muon_test::Server) {
    let (rt, _api, browser) = setup_auth(server).await;
    let mut profile = Profile::new(Some(TEST_USER_ID.to_owned()));
    let attempt = profile.begin().unwrap();
    profile
        .login(attempt.clone(), rt, features(), browser)
        .await
        .unwrap();
    assert!(profile.authenticated());
    assert!(attempt.exists().await);
    assert_eq!(profile.visible_agents().await.unwrap(), 0);
    assert!(profile.begin().is_err());
    profile.disconnect().await;
    assert!(!profile.authenticated() && !attempt.exists().await);
    assert!(attempt.save(b"late").await.is_err());
    assert!(profile.visible_agents().await.is_err());
}
#[muon_test::test]
async fn cancel_then_retry(server: muon_test::Server) {
    let (rt, _api, browser) = setup_auth(server).await;
    let mut profile = Profile::new(None);
    let attempt = profile.begin().unwrap();
    let cancel = Arc::new(SyntheticBrowser {
        cancel: Some(attempt.clone()),
        ..Default::default()
    });
    assert!(
        profile
            .login(attempt.clone(), rt.clone(), features(), cancel)
            .await
            .is_err()
    );
    assert!(!profile.authenticated() && !attempt.exists().await);
    let fresh = profile.begin().unwrap();
    profile.login(fresh, rt, features(), browser).await.unwrap();
    attempt.cancel();
    assert!(profile.authenticated());
}
#[muon_test::test]
async fn mismatched_profile_and_account(server: muon_test::Server) {
    let (rt, _api, browser) = setup_auth(server).await;
    let mut profile = Profile::new(Some("different".to_string()));
    let mut other = Profile::<Mock>::new(None);
    let wrong = other.begin().unwrap();
    assert!(
        profile
            .login(wrong.clone(), rt.clone(), features(), browser.clone())
            .await
            .is_err()
    );
    assert!(wrong.pending());
    let fresh = profile.begin().unwrap();
    assert!(
        profile
            .login(fresh.clone(), rt, features(), browser)
            .await
            .is_err()
    );
    assert!(!profile.authenticated() && !fresh.exists().await);
}

#[muon_test::test]
async fn invalid_unlock_does_not_commit_session(server: muon_test::Server) {
    let (rt, _api, mut browser) = setup_auth(server).await;
    Arc::get_mut(&mut browser).unwrap().fixture =
        zeroize::Zeroizing::new("deliberately-invalid-synthetic".to_string());
    let mut profile = Profile::new(None);
    let attempt = profile.begin().unwrap();
    assert!(
        profile
            .login(attempt.clone(), rt, features(), browser)
            .await
            .is_err()
    );
    assert!(!attempt.exists().await && !profile.authenticated());
    assert!(profile.visible_agents().await.is_err());
}
