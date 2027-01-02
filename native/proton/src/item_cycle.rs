// SPDX-License-Identifier: GPL-3.0-or-later
// Exercise the actual grant path against the upstream loopback service.
use super::*;
use crate::{
    domain::{ItemState, LoginItem, VaultData, VaultDisplayPreferences, crypto::EncryptionTag},
    test_tools::*,
    utils::b64_encode,
};
use serde_json::json;
use std::sync::atomic::{AtomicBool, Ordering::SeqCst};

#[derive(Default)]
struct Screen {
    cancel: bool,
    deny_reservation: bool,
    confirmed: AtomicBool,
    reserved: AtomicBool,
    cleared: AtomicBool,
}

impl PhonePlatform for Screen {
    fn open_login(&self, _: String) -> bool {
        panic!()
    }
    fn consume(&self, _: String, _: i64) -> bool {
        panic!()
    }
    fn created(&self, _: String, _: String) -> bool {
        panic!()
    }
    fn pick(&self, _: String, options: Vec<String>) -> Vec<u32> {
        assert_eq!(options, ["Studio"]);
        vec![0]
    }
    fn pick_items(&self, _: String, options: Vec<String>, count: u32) -> Vec<u32> {
        assert_eq!(count, 2);
        assert_eq!(options.len(), 2);
        vec![0, 1]
    }
    fn confirm(&self, _: String) -> bool {
        self.confirmed.store(true, SeqCst);
        !self.cancel
    }
    fn reserve(&self, topic: String, _: i64) -> bool {
        assert_eq!(topic, format!("items-{}", handle("agent")));
        self.reserved.store(true, SeqCst);
        !self.deny_reservation
    }
    fn removed(&self, topic: String) {
        assert_eq!(topic, format!("items-{}", handle("agent")));
        self.cleared.store(true, SeqCst);
    }
}

#[muon_test::test]
async fn renamed_vault_stops_grant_before_reservation(server: muon_test::Server) {
    cycle(server, Scenario::Renamed).await
}

#[muon_test::test]
async fn agent_renewed_during_grants_is_deleted(server: muon_test::Server) {
    cycle(server, Scenario::Renewed).await
}

#[muon_test::test]
async fn stable_agent_receives_exact_items_without_deletion(server: muon_test::Server) {
    cycle(server, Scenario::Stable).await
}

#[muon_test::test]
async fn cancelling_confirmation_leaves_agent_untouched(server: muon_test::Server) {
    cycle(server, Scenario::Cancelled).await
}

#[muon_test::test]
async fn duplicate_reservation_leaves_agent_untouched(server: muon_test::Server) {
    cycle(server, Scenario::Duplicate).await
}

#[muon_test::test]
async fn failed_second_grant_deletes_agent(server: muon_test::Server) {
    cycle(server, Scenario::Partial).await
}

#[muon_test::test]
async fn failed_rollback_keeps_recovery_pending(server: muon_test::Server) {
    cycle(server, Scenario::Uncertain).await
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Scenario {
    Cancelled,
    Duplicate,
    Partial,
    Uncertain,
    Renamed,
    Renewed,
    Stable,
}

async fn cycle(server: muon_test::Server, scenario: Scenario) {
    const PAT: &str = "/account/v4/personal-access-token";
    const ACCESS: &str = "/pass/v1/personal-access-token/agent/access";
    let (raw, api) = server.client::<()>();
    let owner = make_test_pass_client_with_setup(raw, &api, PlanType::Free).await;
    let path = std::path::PathBuf::from(std::env::var("TEST_JOB").unwrap());
    let fixture = std::fs::read_to_string(path.join("items")).unwrap();
    let (link, key) = fixture.split_once('\n').unwrap();
    let job = Job::parse(link, "studio", now()).unwrap();
    let encrypted = b64_encode(owner.encrypt_for_user_key(hex::decode(key).unwrap()).await);
    let mut inventories = Vec::new();
    // Initial check, preflight, two grants, post-grant check.
    for check in 0..5 {
        let expires = job.expiry + i64::from(check == 4 && scenario == Scenario::Renewed);
        let key = encrypted.clone();
        inventories.push(api.handler(PAT, move |_| {
            success(json!({
                "PersonalAccessTokens":{"PersonalAccessTokens":[{
                    "Name":"Sample", "PersonalAccessTokenID":"agent","PersonalAccessTokenKey":key,
                    "ExpireTime":expires,"CreateTime":1,"ModifyTime":1,"Flags":{"PassAgent":true}
                }],"Total":1,"LastToken":null}
            }))
        }));
    }
    let mut revisions = vec![];
    for id in ["Build", "Server"] {
        let mut data = create_random_item();
        data.title = id.into();
        data.content = ItemContent::Login(LoginItem {
            username: "fixture".into(),
            email: String::new(),
            password: String::new(),
            totp_uri: String::new(),
            urls: vec![],
            passkeys: vec![],
            autofill_urls: vec![],
        });
        let item = encrypt_item_contents(data);
        let key = b64_encode(item.encrypted_item_key);
        let revision = ItemRevisionBuilder::new(id.into())
            .with_content(b64_encode(item.encrypted_contents))
            .with_item_key(Some(key.clone()))
            .with_state(ItemState::Active as u8)
            .build();
        revisions.push(revision.clone());
        setup_item_revision(&api, "vault", id, revision);
        api.handler(format!("/pass/v1/share/vault/item/{id}/key"), move |_| {
            success(json!({"Code":1000,"Keys":{"Keys":[{"KeyRotation":1,"Key":key}],"Total":1}}))
        });
    }
    let mut snapshots = vec![];
    for refreshed in [false, true] {
        let name = if refreshed && scenario == Scenario::Renamed {
            "Renamed"
        } else {
            "Studio"
        };
        let vault = VaultData {
            name: name.into(),
            description: String::new(),
            display_preferences: VaultDisplayPreferences::default(),
        };
        let content = b64_encode(encrypt_for_vault_key(
            &vault.serialize().unwrap(),
            EncryptionTag::VaultContent,
        ));
        snapshots.push(api.handler("/pass/v1/share", move |_| success(json!({"Shares":[{
            "ShareID":"vault","AddressID":TEST_ADDRESS_ID,"VaultID":TEST_VAULT_ID,
            "TargetType":1,"TargetID":TEST_VAULT_ID,"Owner":true,"Permission":0,"ShareRoleID":"1",
            "Content":content,"ContentKeyRotation":1,"ContentFormatVersion":1,"CreateTime":1
        }]}))));
        setup_share_keys(&api, "vault");
        let rows = revisions.clone();
        api.handler("/pass/v1/share/vault/item", move |_| {
            success(json!({
                "Items":{"RevisionsData":rows, "LastToken":null}
            }))
        });
        api.handler_with_method(Method::GET, ACCESS, |_| {
            success(json!({"Shares":[],"LastToken":null}))
        });
    }
    let readback = api.handler_with_method(Method::GET, ACCESS, |_| {
        success(json!({"Shares":[
            {"ShareID":"a","ParentShareID":"vault","TargetID":"Build","TargetType":2,"ShareRoleID":"3"},
            {"ShareID":"b","ParentShareID":"vault","TargetID":"Server","TargetType":2,"ShareRoleID":"3"}
        ],"LastToken":null}))
    });
    let first = api.handler_with_method(Method::POST, ACCESS, |_| success_code());
    let second = api.handler_with_method(Method::POST, ACCESS, move |_| {
        if matches!(scenario, Scenario::Partial | Scenario::Uncertain) {
            response_from_status_and_payload(422, json!({"Code":2001,"Error":"Grant failed"}))
        } else {
            success_code()
        }
    });
    let deleted = api.handler_with_method(Method::DELETE, format!("{PAT}/agent"), move |_| {
        if scenario == Scenario::Uncertain {
            response_from_status_and_payload(422, json!({"Code":2001,"Error":"Deletion failed"}))
        } else {
            success_code()
        }
    });
    let screen = Screen {
        cancel: scenario == Scenario::Cancelled,
        deny_reservation: scenario == Scenario::Duplicate,
        ..Default::default()
    };
    let result = grant(&owner, link, "studio", "owner@example.invalid", &screen).await;
    if scenario == Scenario::Stable {
        result.unwrap();
    } else {
        assert!(result.is_err());
    }
    assert!(screen.confirmed.load(SeqCst));
    if scenario != Scenario::Cancelled {
        assert_hit!(snapshots[1]);
    }
    if matches!(
        scenario,
        Scenario::Renamed | Scenario::Cancelled | Scenario::Duplicate
    ) {
        assert_eq!(
            screen.reserved.load(SeqCst),
            scenario == Scenario::Duplicate
        );
        assert!(!screen.cleared.load(SeqCst));
        assert_not_hit!(first);
        assert_not_hit!(deleted);
    } else {
        assert_hit!(first);
        assert_hit!(second);
        assert!(screen.reserved.load(SeqCst));
        if !matches!(scenario, Scenario::Partial | Scenario::Uncertain) {
            assert_hit!(inventories[4]);
        }
        if scenario == Scenario::Stable {
            assert_hit!(readback);
            assert_not_hit!(deleted);
        } else {
            assert_not_hit!(readback);
            assert_hit!(deleted);
        }
        assert_eq!(screen.cleared.load(SeqCst), scenario != Scenario::Uncertain);
    }
}
