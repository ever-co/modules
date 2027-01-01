// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

use ever_module_context::ExecutionContext;
use ever_module_events::EventOutbox;
use serde::{Deserialize, Deserializer, Serialize};
use std::fmt;
use std::future::Future;

/// Stable service failures. The host can log its internal causes at the port boundary.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Error {
    AccessDenied,
    SubjectNotFound,
    ChannelNotFound,
    RevisionConflict,
    InvalidCommand,
    InvalidSnapshot,
    InvalidPlan,
    InvalidCommit,
    InvalidEvent,
    Configuration,
    Storage,
    Outbox,
    Commit,
    Rollback,
    /// Stable error code returned by the publication primitive.
    Rule(&'static str),
}

impl Error {
    pub const fn code(self) -> &'static str {
        match self {
            Self::AccessDenied => "ACCESS_DENIED",
            Self::SubjectNotFound => "SUBJECT_NOT_FOUND",
            Self::ChannelNotFound => "CHANNEL_NOT_FOUND",
            Self::RevisionConflict => "REVISION_CONFLICT",
            Self::InvalidCommand => "INVALID_COMMAND",
            Self::InvalidSnapshot => "INVALID_SNAPSHOT",
            Self::InvalidPlan => "INVALID_PLAN",
            Self::InvalidCommit => "INVALID_COMMIT",
            Self::InvalidEvent => "INVALID_EVENT",
            Self::Configuration => "INVALID_CONFIGURATION",
            Self::Storage => "STORAGE_FAILED",
            Self::Outbox => "OUTBOX_FAILED",
            Self::Commit => "COMMIT_FAILED",
            Self::Rollback => "ROLLBACK_FAILED",
            Self::Rule(code) => code,
        }
    }
}

impl fmt::Display for Error {
    fn fmt(&self, out: &mut fmt::Formatter<'_>) -> fmt::Result {
        out.write_str(self.code())
    }
}
impl std::error::Error for Error {}

pub type Result<T> = std::result::Result<T, Error>;

// An omitted variant identifies a product. Explicit null must never turn a variant edit into a product edit.
fn present<'de, D: Deserializer<'de>>(input: D) -> std::result::Result<Option<String>, D::Error> {
    String::deserialize(input).map(Some)
}

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Subject {
    pub product_id: String,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    pub variant_id: Option<String>,
}

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Change {
    pub channel_id: String,
    /// Passed through to the planner so invalid statuses retain their primitive error code.
    pub status: String,
    pub first_published_at: Option<i64>,
}

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Command {
    pub subject: Subject,
    pub expected_revision: String,
    pub changes: Vec<Change>,
}

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Publication {
    pub channel_id: String,
    pub status: String,
    pub published_at: Option<i64>,
    pub unpublished_at: Option<i64>,
}

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Variant {
    pub id: String,
    pub product_id: String,
    pub rows: Vec<Publication>,
}

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Snapshot {
    pub tenant_id: String,
    pub organization_id: String,
    pub product_id: String,
    /// One opaque revision covers the product, its variants and every publication row.
    pub revision: String,
    pub enabled: bool,
    pub lifecycle_active: bool,
    pub product: Vec<Publication>,
    pub variant: Option<Variant>,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Channel {
    pub tenant_id: String,
    pub organization_id: String,
    pub id: String,
    pub active: bool,
}

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Plan {
    pub upserts: Vec<Publication>,
    pub removed: Vec<String>,
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize)]
pub struct ChangeResult {
    pub revision: String,
    pub plan: Plan,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Mode {
    Patch,
    Replace,
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum Decision {
    ProductDisabled,
    ProductInactive,
    ProductUnpublished,
    VariantUnpublished,
    Listed,
}

/// The host adapts the publication primitive. Both operations are pure.
pub trait Rules: Send + Sync {
    fn listing(&self, snapshot: &Snapshot, channel_id: &str) -> Result<Decision>;
    fn plan(
        &self,
        current: &[Publication],
        changes: &[Change],
        mode: Mode,
        now: i64,
    ) -> Result<Plan>;
}

pub struct Write<'a> {
    pub subject: &'a Subject,
    pub expected_revision: &'a str,
    pub plan: &'a Plan,
    pub now: i64,
}

/// Scope all queries before loading rows. Dropping an unfinished transaction must abort it.
pub trait Transaction: Send + Sized {
    fn context(&self) -> &ExecutionContext;
    /// Read one consistent snapshot, including all restrictions for the requested variant.
    fn load(&mut self, subject: &Subject) -> impl Future<Output = Result<Option<Snapshot>>> + Send;
    fn channel(&mut self, id: &str) -> impl Future<Output = Result<Option<Channel>>> + Send;
    /// Atomically compare the aggregate revision and stage the plan. Return None on a lost race.
    /// Only commit() may make these writes durable.
    fn write(&mut self, input: Write<'_>) -> impl Future<Output = Result<Option<String>>> + Send;
    fn commit(self) -> impl Future<Output = Result<()>> + Send;
    fn rollback(self) -> impl Future<Output = Result<()>> + Send;
}

/// Supply request-bound transactions, event identifiers and a millisecond clock.
/// The outbox must write through the exact transaction passed to enqueue.
pub trait Host: EventOutbox<Self::Tx, Error = Error> {
    type Tx: Transaction;
    fn begin(&self, context: &ExecutionContext) -> impl Future<Output = Result<Self::Tx>> + Send;
    fn now(&self) -> i64;
    fn event_id(&self) -> String;
}
