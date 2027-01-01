// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

use ever_module_access::{Check, FeatureGate, PermissionChecker, ProviderError};
use ever_module_catalog::*;
use ever_module_context::{ContextInput, ExecutionContext};
use ever_module_events::{Delivery, DomainEvent, EventOutbox};
use serde_json::{Value, json};
use std::sync::{Arc, Mutex};

fn data() -> Value {
    serde_json::from_str(include_str!("../../../spec/catalog/vectors/service.json"))
        .unwrap_or_else(|e| panic!("{e}"))
}

fn overlay(mut base: Value, patch: &Value) -> Value {
    if let Some(fields) = patch.as_object() {
        for (k, v) in fields {
            base[k] = v.clone();
        }
    }
    base
}

fn context(patch: &Value) -> ExecutionContext {
    let mut raw = overlay(
        json!({
            "tenantId":"company","organizationId":"west","correlationId":"request-1",
            "locale":"en","actor":{"kind":"user","id":"alice"},"permissions":[]
        }),
        patch,
    );
    if raw["organizationId"].is_null() {
        raw.as_object_mut().map(|m| m.remove("organizationId"));
    }
    let input: ContextInput = serde_json::from_value(raw).unwrap_or_else(|e| panic!("{e}"));
    input.try_into().unwrap_or_else(|e| panic!("{e}"))
}

fn command(row: &Value) -> Command {
    let mut cmd = data()["command"].clone();
    if row["variant"] == true {
        cmd["subject"]["variantId"] = json!("size");
    }
    if !row["changes"].is_null() {
        cmd["changes"] = row["changes"].clone();
    }
    serde_json::from_value(cmd).unwrap_or_else(|e| panic!("{e}"))
}

#[derive(Default)]
struct Log {
    begins: usize,
    loads: usize,
    writes: usize,
    rollbacks: usize,
    commits: usize,
    events: Vec<Value>,
    permissions: Vec<String>,
}

#[derive(Clone)]
struct Fixture {
    row: Value,
    log: Arc<Mutex<Log>>,
}

impl Fixture {
    fn new(row: Value) -> Self {
        Self {
            row,
            log: Arc::default(),
        }
    }

    fn trace(&self) -> std::sync::MutexGuard<'_, Log> {
        self.log.lock().unwrap_or_else(|e| panic!("{e}"))
    }

    fn service(&self) -> CatalogService<Self, Self, Self> {
        CatalogService::new(self.clone(), self.clone(), self.clone())
            .unwrap_or_else(|e| panic!("{e}"))
    }
}

impl PermissionChecker for Fixture {
    fn check_permission<'a>(&'a self, _: &'a ExecutionContext, key: &'a str) -> Check<'a> {
        self.trace().permissions.push(key.into());
        Box::pin(async {
            if self.row["fail"] == "policy" {
                Err(ProviderError)
            } else {
                Ok(self.row["permission"] != false)
            }
        })
    }
}
impl FeatureGate for Fixture {
    fn check_feature<'a>(&'a self, _: &'a ExecutionContext, key: &'a str) -> Check<'a> {
        assert_eq!(key, "catalog.enabled");
        Box::pin(async { Ok(self.row["feature"] != false) })
    }
}

impl Rules for Fixture {
    fn listing(&self, snapshot: &Snapshot, id: &str) -> Result<Decision> {
        assert_eq!(id, "web");
        let variant = snapshot.variant.as_ref().ok_or(Error::InvalidSnapshot)?;
        assert_eq!(variant.rows.len(), 3);
        assert_eq!(variant.rows[0].channel_id, "counter");
        Ok(Decision::VariantUnpublished)
    }
    fn plan(&self, current: &[Publication], _: &[Change], mode: Mode, now: i64) -> Result<Plan> {
        assert_eq!(now, self.now());
        if self.row["variant"] == true {
            assert_eq!(mode, Mode::Replace);
            assert_eq!(json!(current), data()["variantRows"]);
        } else {
            assert_eq!(mode, Mode::Patch);
        }
        if self.row["fail"] == "rules" {
            return Err(Error::Rule("PUBLICATION_EMPTY_PATCH"));
        }
        let plan = self
            .row
            .get("plan")
            .cloned()
            .unwrap_or_else(|| data()["plan"].clone());
        serde_json::from_value(plan).map_err(|_| Error::InvalidPlan)
    }
}

struct Tx {
    fixture: Fixture,
    ctx: ExecutionContext,
    staged: Option<Value>,
    wrote: bool,
}

impl Host for Fixture {
    type Tx = Tx;
    async fn begin(&self, _: &ExecutionContext) -> Result<Tx> {
        self.trace().begins += 1;
        Ok(Tx {
            fixture: self.clone(),
            ctx: context(&self.row["context"]),
            staged: None,
            wrote: false,
        })
    }
    fn now(&self) -> i64 {
        self.row["now"].as_i64().unwrap_or(0)
    }
    fn event_id(&self) -> String {
        self.row["eventId"].as_str().unwrap_or("event-1").into()
    }
}
impl EventOutbox<Tx> for Fixture {
    type Error = Error;
    fn enqueue<'a>(&'a self, tx: &'a mut Tx, event: &'a DomainEvent) -> Delivery<'a, Error> {
        Box::pin(async move {
            assert!(tx.wrote && tx.staged.is_none() && Arc::ptr_eq(&tx.fixture.log, &self.log));
            tx.staged = Some(json!(event));
            if self.row["fail"] == "outbox" {
                return Err(Error::Storage);
            }
            if self.row["fail"] == "cancel" {
                std::future::pending::<()>().await;
            }
            Ok(())
        })
    }
}

impl Transaction for Tx {
    fn context(&self) -> &ExecutionContext {
        &self.ctx
    }
    async fn load(&mut self, _: &Subject) -> Result<Option<Snapshot>> {
        self.fixture.trace().loads += 1;
        let row = &self.fixture.row;
        if row["fail"] == "load" {
            return Err(Error::Storage);
        }
        let mut snapshot = json!({
            "tenantId":"company","organizationId":"west","productId":"item","enabled":true,
            "lifecycleActive":true,"revision":"v1","product":[],"variant":null
        });
        if row["variant"] == true {
            snapshot["variant"] = json!({"id":"size","productId":row["parent"].as_str().unwrap_or("item"),
                "rows":data()["variantRows"]});
        }
        serde_json::from_value(overlay(snapshot, &row["snapshot"]))
            .map(Some)
            .map_err(|_| Error::InvalidSnapshot)
    }
    async fn channel(&mut self, id: &str) -> Result<Option<Channel>> {
        let row = &self.fixture.row["channel"];
        Ok(Some(Channel {
            id: row["id"].as_str().unwrap_or(id).into(),
            tenant_id: row["tenantId"].as_str().unwrap_or("company").into(),
            organization_id: row["organizationId"].as_str().unwrap_or("west").into(),
            active: row["active"].as_bool().unwrap_or(true),
        }))
    }
    async fn write(&mut self, input: Write<'_>) -> Result<Option<String>> {
        self.fixture.trace().writes += 1;
        assert_eq!(input.expected_revision, "v1");
        assert_eq!(input.now, self.fixture.now());
        assert_eq!(input.subject, &command(&self.fixture.row).subject);
        assert!(!self.wrote);
        self.wrote = true;
        if self.fixture.row["fail"] == "write" {
            return Err(Error::Storage);
        }
        Ok(match self.fixture.row.get("revision") {
            Some(v) => v.as_str().map(String::from),
            None => Some("v2".into()),
        })
    }
    async fn commit(self) -> Result<()> {
        if self.fixture.row["fail"] == "commit" {
            return Err(Error::Storage);
        }
        let mut log = self.fixture.trace();
        log.commits += 1;
        assert_eq!(self.wrote, self.staged.is_some());
        if let Some(event) = self.staged {
            log.events.push(event);
        }
        Ok(())
    }
    async fn rollback(self) -> Result<()> {
        self.fixture.trace().rollbacks += 1;
        if self.fixture.row["fail"] == "rollback" {
            return Err(Error::Storage);
        }
        Ok(())
    }
}

#[tokio::test]
async fn shared_publication_contract() {
    let vectors = data();
    let cases = vectors["cases"]
        .as_array()
        .unwrap_or_else(|| panic!("missing cases"));
    assert_eq!(cases.len(), 26);
    for row in cases {
        let f = Fixture::new(row.clone());
        let reply = f
            .service()
            .change(&context(&Value::Null), &command(row))
            .await;
        let log = f.trace();
        assert_eq!(log.permissions, ["catalog.products.edit"]);
        if let Some(code) = row["error"].as_str() {
            assert_eq!(reply.err().map(Error::code), Some(code), "{}", row["name"]);
            assert_eq!(log.begins, log.rollbacks);
            assert_eq!(log.commits, 0);
            assert!(log.events.is_empty());
            if row["permission"] == false || row["feature"] == false {
                assert_eq!(log.begins, 0);
            }
            if row.get("context").is_some() {
                assert_eq!(log.loads, 0);
            }
            if row.get("revision").is_none() {
                assert_eq!(log.writes, 0);
            }
        } else {
            let result = reply.unwrap_or_else(|e| panic!("{}: {e}", row["name"]));
            assert_eq!(result.revision, "v2");
            assert_eq!(
                json!(result.plan),
                row.get("plan").unwrap_or(&vectors["plan"]).clone()
            );
            assert_eq!(log.events, [row["event"].clone()]);
            assert_eq!((log.commits, log.writes, log.rollbacks), (1, 1, 0));
        }
    }
}

#[test]
fn rejects_malformed_commands_and_duplicate_fields() {
    let vectors = data();
    let cases = vectors["invalid"]
        .as_array()
        .unwrap_or_else(|| panic!("missing cases"));
    assert_eq!(cases.len(), 6);
    for input in cases {
        assert!(serde_json::from_value::<Command>(input.clone()).is_err());
    }
    assert!(serde_json::from_str::<Subject>(r#"{"productId":"p","productId":"q"}"#).is_err());
}

#[tokio::test]
async fn reads_check_view_and_pass_all_channels_without_writes() -> Result<()> {
    let f = Fixture::new(json!({"variant":true}));
    let ctx = context(&Value::Null);
    let subject = command(&f.row).subject;
    assert_eq!(f.service().read(&ctx, &subject).await?.revision, "v1");
    assert_eq!(
        f.service().listing(&ctx, &subject, "web").await?,
        Decision::VariantUnpublished
    );
    let log = f.trace();
    assert_eq!(
        log.permissions,
        ["catalog.products.view", "catalog.products.view"]
    );
    assert_eq!((log.commits, log.writes), (2, 0));
    assert!(log.events.is_empty());
    Ok(())
}

#[tokio::test]
async fn failed_checks_and_transactions_do_not_expose_events() {
    for (row, error) in [
        (json!({"fail":"policy"}), Error::AccessDenied),
        (json!({"fail":"load"}), Error::Storage),
        (json!({"fail":"write"}), Error::Storage),
        (json!({"fail":"outbox"}), Error::Outbox),
        (json!({"fail":"commit"}), Error::Commit),
        (json!({"fail":"rollback","revision":null}), Error::Rollback),
        (
            json!({"fail":"rules"}),
            Error::Rule("PUBLICATION_EMPTY_PATCH"),
        ),
        (json!({"now":253402300800000_i64}), Error::InvalidCommand),
        (json!({"now":-62167219200001_i64}), Error::InvalidCommand),
        (json!({"eventId":"bad\nid"}), Error::InvalidCommand),
        (
            json!({"snapshot":{"product":[{"channelId":"web","status":"unknown"}]}}),
            Error::InvalidSnapshot,
        ),
    ] {
        let f = Fixture::new(row.clone());
        assert_eq!(
            f.service()
                .change(&context(&Value::Null), &command(&row))
                .await,
            Err(error)
        );
        let log = f.trace();
        assert!(log.events.is_empty() && log.commits == 0);
        if error != Error::Commit {
            assert_eq!(log.begins, log.rollbacks);
        }
    }
}

#[tokio::test]
async fn no_organization_denies_before_any_port() {
    let f = Fixture::new(Value::Null);
    let ctx = context(&json!({"organizationId":null}));
    let cmd = command(&f.row);
    assert_eq!(
        f.service().change(&ctx, &cmd).await,
        Err(Error::AccessDenied)
    );
    assert_eq!(
        f.service().read(&ctx, &cmd.subject).await,
        Err(Error::AccessDenied)
    );
    assert_eq!(
        f.service().listing(&ctx, &cmd.subject, "web").await,
        Err(Error::AccessDenied)
    );
    assert_eq!(f.trace().begins, 0);
    assert!(f.trace().permissions.is_empty());
}

#[tokio::test]
async fn cancellation_drops_staged_work_before_commit() {
    let f = Fixture::new(json!({"fail":"cancel"}));
    let service = f.service();
    let ctx = context(&Value::Null);
    let cmd = command(&f.row);
    let mut pending = Box::pin(service.change(&ctx, &cmd));
    let mut cx = std::task::Context::from_waker(std::task::Waker::noop());
    assert!(pending.as_mut().poll(&mut cx).is_pending());
    drop(pending);
    assert_eq!(Arc::strong_count(&f.log), 4);
    let log = f.trace();
    assert_eq!((log.writes, log.commits), (1, 0));
    assert!(log.events.is_empty());
}
