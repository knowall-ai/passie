// SPDX-License-Identifier: GPL-3.0-or-later
// Offline-only extension to the public upstream pass crate test module.
// Nothing here is connected to the Passie app or to a real Proton account.
use crate::domain::PersonalAccessTokenId;
use crate::test_tools::*;
use serde_json::{Value, json};

#[test]
fn external_identity_is_not_proton_first_party() {
    let config = crate::ClientConfig::new("unused".into(), "Passie")
        .unwrap()
        .with_post_login_config(crate::PostLoginConfig {
            create_default_vault: false,
            ..Default::default()
        });
    assert!(!config.post_login_config.create_default_vault);
    assert_eq!(config.child_client_id(), "external-pass-passie");
    assert!(config.app_header().starts_with("external-pass-passie@"));
    config.sdk().unwrap();
}

#[muon_test::test]
async fn owner_creates_agent_with_expiry_and_deletes_it(server: muon_test::Server) {
    let (raw, api) = server.client::<()>();
    let owner = make_test_pass_client_with_setup(raw, &api, PlanType::Free).await;
    const START: i64 = 1_700_000_000;
    const EXPIRES: i64 = START + 3600;
    let created = api.handler("/account/v4/personal-access-token", |_| {
        success(json!({
            "PersonalAccessToken": {
                "PersonalAccessTokenID": "test_agent",
                "Name": "Offline",
                "PersonalAccessTokenKey": "unused",
                "ExpireTime": EXPIRES,
                "CreateTime": START,
                "ModifyTime": START,
                "Token": "synthetic"
            }
        }))
    });
    let deleted = api.handler_with_method(
        Method::DELETE,
        "/account/v4/personal-access-token/test_agent",
        |_| success_code(),
    );
    let recorder = api.new_recorder();
    let result = owner
        .create_personal_access_token_with_name("Offline", EXPIRES, true)
        .await
        .expect("mock creation failed");
    assert_hit!(created);
    let request: Value = last_request!(recorder);
    assert_eq!(request["Flags"]["PassAgent"], true);
    assert_eq!(request["ExpireTime"], EXPIRES);
    assert_eq!(request["Products"], json!(["pass"]));
    assert_eq!(result.expire_time, Some(EXPIRES));
    assert_eq!(result.id, "test_agent");
    // No credential is printed, copied or returned to a user interface.
    owner
        .delete_personal_access_token(&PersonalAccessTokenId::new(result.id))
        .await
        .expect("mock cleanup failed");
    assert_hit!(deleted);
}

#[muon_test::test]
async fn token_session_cannot_issue_agents(server: muon_test::Server) {
    let (raw, api) = server.client::<()>();
    let delegated = make_test_pass_pat_client(raw, &api).await;
    let created = api.handler("/account/v4/personal-access-token", |_| success_code());
    let result = delegated
        .create_personal_access_token_with_name("Offline", 1_700_003_600, true)
        .await;
    assert!(result.is_err());
    assert_not_hit!(created);
}

#[muon_test::test]
async fn agent_session_cannot_grant_or_revoke(server: muon_test::Server) {
    use crate::domain::{AccountType, ShareId, ShareRole};
    let (raw, api) = server.client::<()>();
    let mut restricted = make_test_pass_pat_client(raw, &api).await;
    restricted.set_account_type(AccountType::AgentSession);
    assert!(restricted.is_agent_session());
    let id = PersonalAccessTokenId::new("fake-id".to_string());
    let share = ShareId::new("fake-share".to_string());
    let recorder = api.new_recorder();
    assert!(
        restricted
            .grant_personal_access_token_access(&id, &share, None, &ShareRole::Viewer)
            .await
            .is_err()
    );
    assert!(
        restricted
            .revoke_personal_access_token_access(&id, &share)
            .await
            .is_err()
    );
    assert!(recorder.read().is_empty());
}
