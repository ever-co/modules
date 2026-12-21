// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

#![doc = include_str!("../README.md")]

mod ports;
pub use ports::*;

use chrono::{DateTime, Datelike, SecondsFormat};
use ever_module_access::{AccessManifest, AccessPolicy, Requirements, is_allowed};
use ever_module_context::ExecutionContext;
use ever_module_events::{DomainEvent, EventMetadata, EventScope};
use ever_module_registry::ModuleManifest;
use serde_json::json;
use std::collections::BTreeSet;

const VIEW: &str = "catalog.products.view";
const EDIT: &str = "catalog.products.edit";
const ENABLED: &str = "catalog.enabled";
const MAX_TIME: i64 = (1_i64 << 53) - 1;

pub fn manifest() -> Result<ModuleManifest> {
    let access = AccessManifest::new("catalog", &[VIEW, EDIT], &[ENABLED])
        .map_err(|_| Error::Configuration)?;
    ModuleManifest::new(access, vec![], vec![], vec![], String::new())
        .map_err(|_| Error::Configuration)
}

fn valid(value: &str) -> bool {
    !value.is_empty()
        && value.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}') == value
        && !value.chars().any(char::is_control)
}

fn check_rows(rows: &[Publication], error: Error) -> Result<()> {
    let mut keys = BTreeSet::new();
    for row in rows {
        if !valid(&row.channel_id)
            || !keys.insert(&row.channel_id)
            || !matches!(row.status.as_str(), "DRAFT" | "ACTIVE" | "ARCHIVED")
            || [row.published_at, row.unpublished_at]
                .into_iter()
                .flatten()
                .any(|t| !(-MAX_TIME..=MAX_TIME).contains(&t))
        {
            return Err(error);
        }
    }
    Ok(())
}

fn check_plan(current: &[Publication], command: &Command, plan: &Plan) -> Result<()> {
    check_rows(&plan.upserts, Error::InvalidPlan)?;
    let product = command.subject.variant_id.is_none();
    if (product && (plan.upserts.is_empty() || !plan.removed.is_empty()))
        || plan.upserts.len() != command.changes.len()
        || plan
            .upserts
            .iter()
            .zip(&command.changes)
            .any(|(row, change)| row.channel_id != change.channel_id || row.status != change.status)
    {
        return Err(Error::InvalidPlan);
    }
    if !product {
        let kept: BTreeSet<_> = plan.upserts.iter().map(|row| &row.channel_id).collect();
        let omitted = current
            .iter()
            .map(|row| &row.channel_id)
            .filter(|id| !kept.contains(*id));
        if !omitted.eq(&plan.removed) {
            return Err(Error::InvalidPlan);
        }
    }
    Ok(())
}

fn owns(ctx: &ExecutionContext, tenant: &str, organization: &str) -> bool {
    ctx.tenant_id() == tenant && ctx.organization_id() == Some(organization)
}

async fn load<T: Transaction>(
    tx: &mut T,
    ctx: &ExecutionContext,
    subject: &Subject,
) -> Result<Snapshot> {
    let actual = tx.context();
    if actual.tenant_id() != ctx.tenant_id()
        || actual.organization_id() != ctx.organization_id()
        || actual.actor() != ctx.actor()
        || actual.correlation_id() != ctx.correlation_id()
    {
        return Err(Error::AccessDenied);
    }
    let snapshot = tx.load(subject).await?.ok_or(Error::SubjectNotFound)?;
    if !owns(ctx, &snapshot.tenant_id, &snapshot.organization_id)
        || snapshot.product_id != subject.product_id
        || snapshot.variant.as_ref().map(|v| &v.id) != subject.variant_id.as_ref()
        || snapshot
            .variant
            .as_ref()
            .is_some_and(|v| v.product_id != subject.product_id)
    {
        return Err(Error::SubjectNotFound);
    }
    if !valid(&snapshot.revision) {
        return Err(Error::InvalidSnapshot);
    }
    check_rows(&snapshot.product, Error::InvalidSnapshot)?;
    if let Some(variant) = &snapshot.variant {
        check_rows(&variant.rows, Error::InvalidSnapshot)?;
    }
    Ok(snapshot)
}

async fn channel<T: Transaction>(
    tx: &mut T,
    ctx: &ExecutionContext,
    id: &str,
    active: bool,
) -> Result<()> {
    let row = tx.channel(id).await?.ok_or(Error::ChannelNotFound)?;
    if !owns(ctx, &row.tenant_id, &row.organization_id) || row.id != id || (active && !row.active) {
        return Err(Error::ChannelNotFound);
    }
    Ok(())
}

async fn finish<T: Transaction, V>(tx: T, result: Result<V>) -> Result<V> {
    match result {
        Ok(value) => {
            tx.commit().await.map_err(|_| Error::Commit)?;
            Ok(value)
        }
        Err(error) => {
            tx.rollback().await.map_err(|_| Error::Rollback)?;
            Err(error)
        }
    }
}

/// One configured host. Each operation separately authorizes its caller before opening a transaction.
pub struct CatalogService<H, R, A> {
    host: H,
    rules: R,
    access: A,
    manifest: ModuleManifest,
}

impl<H: Host, R: Rules, A: AccessPolicy> CatalogService<H, R, A> {
    pub fn new(host: H, rules: R, access: A) -> Result<Self> {
        Ok(Self {
            host,
            rules,
            access,
            manifest: manifest()?,
        })
    }

    async fn begin(
        &self,
        ctx: &ExecutionContext,
        subject: &Subject,
        permission: &str,
    ) -> Result<H::Tx> {
        if !valid(&subject.product_id) || subject.variant_id.as_deref().is_some_and(|id| !valid(id))
        {
            return Err(Error::InvalidCommand);
        }
        let requirements = Requirements {
            all_of: &[permission],
            features: &[ENABLED],
        };
        if ctx.organization_id().is_none()
            || !is_allowed(
                self.manifest.access(),
                Some(ctx),
                requirements,
                &self.access,
            )
            .await
        {
            return Err(Error::AccessDenied);
        }
        self.host.begin(ctx).await
    }

    pub async fn read(&self, ctx: &ExecutionContext, subject: &Subject) -> Result<Snapshot> {
        let mut tx = self.begin(ctx, subject, VIEW).await?;
        let result = load(&mut tx, ctx, subject).await;
        finish(tx, result).await
    }

    pub async fn listing(
        &self,
        ctx: &ExecutionContext,
        subject: &Subject,
        channel_id: &str,
    ) -> Result<Decision> {
        if !valid(channel_id) {
            return Err(Error::InvalidCommand);
        }
        let mut tx = self.begin(ctx, subject, VIEW).await?;
        let result = async {
            let snapshot = load(&mut tx, ctx, subject).await?;
            channel(&mut tx, ctx, channel_id, true).await?;
            self.rules.listing(&snapshot, channel_id)
        }
        .await;
        finish(tx, result).await
    }

    pub async fn change(&self, ctx: &ExecutionContext, command: &Command) -> Result<ChangeResult> {
        if !valid(&command.expected_revision) {
            return Err(Error::InvalidCommand);
        }
        let mut tx = self.begin(ctx, &command.subject, EDIT).await?;
        let result = self.stage(&mut tx, ctx, command).await;
        finish(tx, result).await
    }

    async fn stage(
        &self,
        tx: &mut H::Tx,
        ctx: &ExecutionContext,
        command: &Command,
    ) -> Result<ChangeResult> {
        let snapshot = load(tx, ctx, &command.subject).await?;
        if snapshot.revision != command.expected_revision {
            return Err(Error::RevisionConflict);
        }
        let now = self.host.now();
        // Both event implementations require a four-digit UTC year.
        let occurred_at = DateTime::from_timestamp_millis(now)
            .filter(|stamp| (0..=9999).contains(&stamp.year()))
            .ok_or(Error::InvalidCommand)?
            .to_rfc3339_opts(SecondsFormat::Millis, true);
        let (current, mode) = match &snapshot.variant {
            Some(variant) => (&variant.rows, Mode::Replace),
            None => (&snapshot.product, Mode::Patch),
        };
        let plan = self.rules.plan(current, &command.changes, mode, now)?;
        check_plan(current, command, &plan)?;
        for row in &plan.upserts {
            channel(tx, ctx, &row.channel_id, row.status == "ACTIVE").await?;
        }
        let event_id = self.host.event_id();
        if !valid(&event_id) {
            return Err(Error::InvalidCommand);
        }
        let revision = tx
            .write(Write {
                subject: &command.subject,
                expected_revision: &command.expected_revision,
                plan: &plan,
                now,
            })
            .await?
            .ok_or(Error::RevisionConflict)?;
        if !valid(&revision) || revision == command.expected_revision {
            return Err(Error::InvalidCommit);
        }
        let event = DomainEvent::new(
            EventMetadata {
                scope: EventScope {
                    tenant_id: snapshot.tenant_id,
                    organization_id: Some(snapshot.organization_id),
                },
                event_id,
                correlation_id: ctx.correlation_id().into(),
                event_type: "catalog.publication-changed".into(),
                version: 1,
                occurred_at,
            },
            &json!({
                "subject": command.subject, "revision": revision,
                "upserts": plan.upserts, "removed": plan.removed,
            }),
        )
        .map_err(|_| Error::InvalidEvent)?;
        self.host
            .enqueue(tx, &event)
            .await
            .map_err(|_| Error::Outbox)?;
        Ok(ChangeResult { revision, plan })
    }
}
