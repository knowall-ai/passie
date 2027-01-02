#[muon_test::test]
async fn owner_inventory_rejects_unreadable_entries(server: muon_test::Server) {
    let (rt, api, browser) = setup_auth(server).await;
    let mut profile = Profile::new(None);
    let attempt = profile.begin().unwrap();
    profile
        .login(attempt, rt, features(), browser)
        .await
        .unwrap();
    assert_eq!(profile.visible_agents().await.unwrap(), 0);
    let handled=api.handler("/account/v4/personal-access-token",|_|success(json!({"PersonalAccessTokens":{"PersonalAccessTokens":[{
        "Name":"Fixture","PersonalAccessTokenID":"unavailable","PersonalAccessTokenKey":"invalid!","ExpireTime":null,"CreateTime":0,"ModifyTime":0,"Flags":{"PassAgent":true}
    }],"Total":1,"LastToken":null}})));
    assert!(profile.visible_agents().await.is_err());
    assert_hit!(handled);
    profile.disconnect().await;
}

#[muon_test::test]
async fn round_trip(server: muon_test::Server) {
    job(server, Reply::Viewer).await;
}
#[muon_test::test]
async fn refuse_editor_and_delete(server: muon_test::Server) {
    job(server, Reply::Editor).await;
}

#[muon_test::test]
async fn refuse_different_vault_and_delete(server: muon_test::Server) {
    job(server, Reply::OtherVault).await;
}
#[muon_test::test]
async fn refuse_partial_grants_and_delete(server: muon_test::Server) {
    job(server, Reply::Partial).await;
}

#[muon_test::test]
async fn refuse_vault_removed_during_approval(server: muon_test::Server) {
    job(server, Reply::Disappeared).await;
}

#[muon_test::test]
async fn invalid_created_id_keeps_pending_reservation(server: muon_test::Server) {
    job(server, Reply::InvalidId).await;
}

#[derive(Clone, Copy)]
enum Reply {
    InvalidId,
    Disappeared,
    Viewer,
    Editor,
    OtherVault,
    Partial,
}

async fn job(server: muon_test::Server, reply: Reply) {
    use super::{
        issuer::{self, Journal},
        wire::Request,
    };
    use crate::domain::{
        PersonalAccessTokenId, ShareRole, TargetType, VaultData, VaultDisplayPreferences, crypto,
    };
    use crate::share::keys::{GetShareKeysResponse, ShareKeyList, ShareKeyResponse};
    use crate::share::list::{GetSharesResponse, ShareResponse};
    use serde_json::Value;
    use std::cell::Cell;
    struct Log(Cell<u8>);
    impl Journal for Log {
        fn reserve(&self, _: &str, _: i64) -> bool {
            if self.0.get() != 0 {
                return false;
            }
            self.0.set(1);
            true
        }
        fn created(&self, _: &str, id: &str) -> bool {
            assert_eq!(self.0.get(), 1);
            assert_eq!(id, "fixture_id");
            self.0.set(2);
            true
        }
        fn removed(&self, _: &str) {
            self.0.set(3);
        }
    }
    const PATH: &str = "/account/v4/personal-access-token";
    const GRANTS: &str = "/pass/v1/personal-access-token/fixture_id/access";
    const PARENT_SHARE_ID: &str = "owner_share";
    const VAULT_ID: &str = "fixture_vault";
    const VAULT_NAME: &str = "Offline";
    const SHARE_KEY_PATH: &str = "/pass/v1/share/owner_share/key";
    let (rt, api, browser) = setup_auth(server).await;
    let mut profile = Profile::new(None);
    let attempt = profile.begin().unwrap();
    profile
        .login(attempt, rt, features(), browser)
        .await
        .unwrap();
    assert_eq!(profile.visible_agents().await.unwrap(), 0);
    let client = profile.owner.as_ref().unwrap();
    let dir = std::path::PathBuf::from(std::env::var("TEST_JOB").unwrap());
    let input = std::fs::read_to_string(dir.join("request")).unwrap();
    let (link, code) = input.split_once('\n').unwrap();
    let now = issuer::now();
    assert!(Request::read(link, "other", code.into(), now).is_err());
    assert!(Request::read(link, "studio", "invalid".into(), now).is_err());
    assert!(Request::read(link, "studio", code.into(), now + 301).is_err());
    assert!(
        Request::read(
            &link.replace("viewer", "editor"),
            "studio",
            code.into(),
            now
        )
        .is_err()
    );
    let req = Request::read(link, "studio", code.into(), now).unwrap();
    let log = Log(Cell::new(0));
    // SHARE_FIXTURE
    let vault = issuer::resolve(client, &req.vault).await.unwrap();
    if matches!(reply, Reply::Disappeared) {
        let refreshed = api.handler_with_method(Method::GET, "/pass/v1/share", |_| {
            success(GetSharesResponse { shares: vec![] })
        });
        assert!(issuer::issue(client, &req, &vault, &log).await.is_err());
        assert_hit!(refreshed);
        assert_eq!(log.0.get(), 0);
        profile.disconnect().await;
        return;
    }
    let stale = crate::domain::ShareId::new("replaced_share".into());
    assert!(issuer::issue(client, &req, &stale, &log).await.is_err());
    assert_eq!(log.0.get(), 0);
    let row = Arc::new(Mutex::new(Value::Null));
    let record = row.clone();
    let recorder = api.new_recorder();
    let created = api.handler_with_method(Method::POST, PATH, move |_| {
        let mut item: Value = last_request!(recorder);
        assert_eq!(item["Flags"]["PassAgent"], true);
        assert!((3590..=3600).contains(&(item["ExpireTime"].as_i64().unwrap() - issuer::now())));
        item["CreateTime"] = json!(now);
        item["ModifyTime"] = json!(now);
        item["PersonalAccessTokenID"] = if matches!(reply, Reply::InvalidId) {
            json!("invalid/id")
        } else {
            json!("fixture_id")
        };
        *record.lock() = item.clone();
        item["Token"] = json!("pst_fixtureonly");
        success(json!({"PersonalAccessToken":item}))
    });
    if matches!(reply, Reply::InvalidId) {
        assert!(issuer::issue(client, &req, &vault, &log).await.is_err());
        assert_hit!(created);
        assert_eq!(log.0.get(), 1);
        profile.disconnect().await;
        return;
    }
    for _ in 0..2 {
        let row = row.clone();
        api.handler_with_method(Method::GET,PATH,move |_|success(json!({"PersonalAccessTokens":{"PersonalAccessTokens":[row.lock().clone()],"Total":1,"LastToken":null}})));
    }
    let recorder = api.new_recorder();
    let granted = api.handler_with_method(Method::POST, GRANTS, move |_| {
        let grant: Value = last_request!(recorder);
        assert_eq!(grant["ShareID"], PARENT_SHARE_ID);
        assert_eq!(grant["ShareRoleID"], "3");
        success_code()
    });
    api.handler_with_method(Method::GET, GRANTS, move |_| {
        let parent = if matches!(reply, Reply::OtherVault) {
            "another"
        } else {
            PARENT_SHARE_ID
        };
        let role = if matches!(reply, Reply::Editor) {
            "2"
        } else {
            "3"
        };
        let next = matches!(reply, Reply::Partial).then_some("another-page");
        success(json!({
            "Shares":[{"ShareID":"grant_id", "ParentShareID":parent,
                "TargetType":TargetType::Vault.value(), "ShareRoleID":role, "ExpireTime":null}],
            "LastToken":next
        }))
    });
    let deleted = api.handler_with_method(
        Method::DELETE,
        "/account/v4/personal-access-token/fixture_id",
        |_| success_code(),
    );
    let result = issuer::issue(client, &req, &vault, &log).await;
    assert_hit!(created);
    assert_hit!(granted);
    if !matches!(reply, Reply::Viewer) {
        assert!(result.is_err());
        assert_eq!(log.0.get(), 3);
    } else {
        std::fs::write(dir.join("result"), result.unwrap()).unwrap();
        assert_eq!(log.0.get(), 2);
        assert!(issuer::issue(client, &req, &vault, &log).await.is_err());
        client
            .delete_personal_access_token(&PersonalAccessTokenId::new("fixture_id".to_owned()))
            .await
            .unwrap();
    }
    assert_hit!(deleted);
    profile.disconnect().await;
}
