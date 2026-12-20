// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

#![cfg(feature = "sqlite")]

use ever_module_context::{ActorInput, ContextInput, ExecutionContext};
use ever_module_repository_sea_orm::{Error, GLOBAL_WRITE_PERMISSION, Host, Scope};
use sea_orm::{ConnectOptions, ConnectionTrait, Database, DatabaseConnection, DbErr};
use serde::Deserialize;

type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;

fn sample(tenant: &str, org: Option<&str>) -> Result<ExecutionContext> {
    Ok(ExecutionContext::try_from(ContextInput {
        actor: ActorInput {
            id: "reader".into(),
            kind: "user".into(),
        },
        tenant_id: tenant.into(),
        organization_id: org.map(String::from),
        permissions: vec![],
        locale: "en".into(),
        correlation_id: "probe".into(),
    })?)
}

async fn fixture() -> std::result::Result<DatabaseConnection, DbErr> {
    let mut options = ConnectOptions::new("sqlite::memory:");
    options.max_connections(1).sqlx_logging(false);
    let db = Database::connect(options).await?;
    for name in ["stock", "outbox"] {
        db.execute_unprepared(&format!(
            r#"CREATE TABLE {name} (
            "tenantId" VARCHAR(96) NOT NULL, "organizationId" VARCHAR(96) NOT NULL,
            "id" VARCHAR(96) NOT NULL, "body" VARCHAR(96) NOT NULL,
            PRIMARY KEY ("tenantId", "organizationId", "id")
        )"#
        ))
        .await?;
    }
    db.execute_unprepared(
        r#"CREATE TABLE directory (
        "tenantId" TEXT NOT NULL, "id" TEXT NOT NULL, "body" TEXT NOT NULL,
        PRIMARY KEY ("tenantId","id")
    )"#,
    )
    .await?;
    Ok(db)
}

#[tokio::test]
async fn a_rung_table_states_its_scope_columns_absent() -> Result<()> {
    let db = fixture().await?;
    // A rung table keeps the scope columns and makes them nullable: the local ID is the whole key.
    db.execute_unprepared(
        r#"CREATE TABLE catalog (
            "tenantId" TEXT, "organizationId" TEXT, "id" TEXT NOT NULL, "body" TEXT NOT NULL,
            PRIMARY KEY ("id")
        )"#,
    )
    .await?;
    let host = Host::new(db);
    let installation = host.bind("catalog", Scope::Global, &["body"])?;
    let stock = host.bind("catalog", Scope::Tenant, &["body"])?;
    let granted = ExecutionContext::try_from(ContextInput {
        actor: ActorInput {
            id: "installer".into(),
            kind: "service".into(),
        },
        tenant_id: "t0".into(),
        organization_id: None,
        permissions: vec![GLOBAL_WRITE_PERMISSION.into()],
        locale: "en".into(),
        correlation_id: "probe".into(),
    })?;
    host.transaction(&granted, async |unit| {
        unit.insert(&installation, "inst-1", &[("body", "shared")])
            .await
    })
    .await?;
    // A user actor with its own tenant cannot write the rung below its own.
    let reader = sample("t1", Some("west"))?;
    assert!(matches!(
        host.transaction(&reader, async |unit| {
            unit.insert(&installation, "inst-2", &[("body", "nope")])
                .await
        })
        .await,
        Err(Error::Forbidden)
    ));
    host.transaction(&reader, async |unit| {
        unit.insert(&stock, "own", &[("body", "mine")]).await?;
        // The global binding sees exactly the rows that name no tenant, and reports the absence as `None`.
        let rows = unit.find(&installation, &[&[]]).await?;
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0]["id"], "inst-1");
        assert_eq!(rows[0]["tenantId"], None);
        assert_eq!(rows[0]["organizationId"], None);
        // A read that names a tenant never reaches up to the installation row.
        assert!(
            unit.find(&installation, &[&[("id", "own")]])
                .await?
                .is_empty()
        );
        let own = unit.find(&stock, &[&[]]).await?;
        assert_eq!(own.len(), 1);
        assert_eq!(own[0]["tenantId"].as_deref(), Some("t1"));
        assert_eq!(own[0]["organizationId"], None);
        Ok(())
    })
    .await?;
    Ok(())
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Case {
    scope: [String; 2],
    id: String,
    body: String,
    visible: String,
}

#[tokio::test]
async fn aborting_a_callback_releases_the_same_connection() -> Result<()> {
    let host = Host::new(fixture().await?);
    let stock = host.bind("stock", Scope::Organization, &["body"])?;
    let who = sample("t", Some("west"))?;
    let (writer, target, actor) = (host.clone(), stock.clone(), who.clone());
    let (inserted, wait) = tokio::sync::oneshot::channel();
    let task = tokio::spawn(async move {
        writer
            .transaction(&actor, async move |unit| {
                unit.insert(&target, "cancel", &[("body", "uncommitted")])
                    .await?;
                inserted.send(()).map_err(|()| Error::Aborted)?;
                std::future::pending::<std::result::Result<(), Error>>().await
            })
            .await
    });
    wait.await?;
    task.abort();
    assert!(matches!(task.await, Err(error) if error.is_cancelled()));
    host.transaction(&who, async |unit| {
        assert!(unit.find(&stock, &[&[]]).await?.is_empty());
        unit.insert(&stock, "cancel", &[("body", "committed")])
            .await
    })
    .await?;
    host.transaction(&who, async |unit| {
        let rows = unit.find(&stock, &[&[]]).await?;
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0]["body"].as_deref(), Some("committed"));
        Ok(())
    })
    .await?;
    Ok(())
}

#[tokio::test]
async fn independent_scopes_and_branches() -> Result<()> {
    let db = fixture().await?;
    let host = Host::new(db);
    let stock = host.bind("stock", Scope::Organization, &["body"])?;
    let outbox = host.bind_outbox("outbox", Scope::Organization)?;
    let events = host.bind("outbox", Scope::Organization, &["body"])?;
    let cases: Vec<Case> = serde_json::from_str(include_str!(
        "../../../spec/repository-sea-orm/vectors/rows.json"
    ))?;
    assert_eq!(cases.len(), 13);
    let mut tasks = tokio::task::JoinSet::new();
    for row in &cases {
        let context = sample(&row.scope[0], Some(&row.scope[1]))?;
        let (host, stock, outbox) = (host.clone(), stock.clone(), outbox.clone());
        let (id, body) = (row.id.clone(), row.body.clone());
        tasks.spawn(async move {
            host.transaction(&context, async |unit| {
                unit.insert(&stock, &id, &[("body", &body)]).await?;
                unit.enqueue(&outbox, &id, &body).await
            })
            .await
        });
    }
    while let Some(done) = tasks.join_next().await {
        done??;
    }
    let actor = sample("t0", Some("west"))?;
    host.transaction(&actor, async |unit| {
        let filters = &[&[("id", "missing")][..], &[("id", "same")][..]];
        assert_eq!(
            unit.update(&stock, filters, &[("body", "edited")]).await?,
            1
        );
        Ok(())
    })
    .await?;
    for row in &cases {
        let who = sample(&row.scope[0], Some(&row.scope[1]))?;
        host.transaction(&who, async |unit| {
            let rows = unit
                .find(&stock, &[&[("body", "never")], &[("id", "same")]])
                .await?;
            assert_eq!(rows.len(), 1);
            assert_eq!(rows[0]["body"].as_deref(), Some(row.visible.as_str()));
            assert_eq!(rows[0]["tenantId"].as_deref(), Some(row.scope[0].as_str()));
            assert_eq!(
                rows[0]["organizationId"].as_deref(),
                Some(row.scope[1].as_str())
            );
            let messages = unit.find(&events, &[&[]]).await?;
            assert_eq!(messages.len(), 1);
            assert_eq!(messages[0]["body"].as_deref(), Some(row.body.as_str()));
            Ok(())
        })
        .await?;
    }
    host.transaction(&actor, async |unit| {
        assert_eq!(unit.remove(&stock, &[&[("id", "same")]]).await?, 1);
        assert!(unit.find(&stock, &[&[]]).await?.is_empty());
        Ok(())
    })
    .await?;
    let neighbor = sample("t0", Some("east"))?;
    host.transaction(&neighbor, async |unit| {
        assert_eq!(unit.find(&stock, &[&[]]).await?.len(), 1);
        Ok(())
    })
    .await?;
    Ok(())
}

#[tokio::test]
async fn caught_failures_cannot_commit() -> Result<()> {
    let db = fixture().await?;
    let host = Host::new(db);
    let stock = host.bind("stock", Scope::Organization, &["body"])?;
    let outbox = host.bind_outbox("outbox", Scope::Organization)?;
    let events = host.bind("outbox", Scope::Organization, &["body"])?;
    let context = sample("t", Some("west"))?;
    let failure = host
        .transaction(&context, async |unit| {
            unit.insert(&stock, "one", &[("body", "A")]).await?;
            unit.enqueue(&outbox, "e", "first").await?;
            let duplicate = unit.enqueue(&outbox, "e", "second").await;
            assert!(matches!(duplicate, Err(Error::Database(_))));
            assert!(matches!(
                unit.find(&stock, &[&[]]).await,
                Err(Error::Aborted)
            ));
            Ok(())
        })
        .await;
    assert!(matches!(failure, Err(Error::Aborted)));
    host.transaction(&context, async |unit| {
        assert!(unit.find(&stock, &[&[]]).await?.is_empty());
        assert!(unit.find(&events, &[&[]]).await?.is_empty());
        unit.insert(&stock, "one", &[("body", "A")]).await?;
        unit.enqueue(&outbox, "e", "first").await
    })
    .await?;
    let result = host
        .transaction(&context, async |unit| {
            unit.update(&stock, &[&[("id", "one")]], &[("body", "changed")])
                .await?;
            unit.enqueue(&outbox, "other", "two").await?;
            Err::<(), _>(Error::Aborted)
        })
        .await;
    assert!(matches!(result, Err(Error::Aborted)));
    host.transaction(&context, async |unit| {
        assert_eq!(
            unit.find(&stock, &[&[]]).await?[0]["body"].as_deref(),
            Some("A")
        );
        assert_eq!(unit.find(&events, &[&[]]).await?.len(), 1);
        Ok(())
    })
    .await?;
    Ok(())
}

#[tokio::test]
async fn declarations_and_mutations_fail_closed() -> Result<()> {
    let host = Host::new(fixture().await?);
    let other = Host::new(fixture().await?);
    for name in ["", "stock.id", "stock;", "1stock", "İd"] {
        assert!(host.bind(name, Scope::Tenant, &["body"]).is_err());
    }
    for columns in [
        &[][..],
        &["Id"],
        &["tenantID"],
        &["OrganizationID"],
        &["body", "BODY"],
        &["x.y"],
    ] {
        assert!(host.bind("stock", Scope::Tenant, columns).is_err());
    }
    let stock = host.bind("stock", Scope::Organization, &["body"])?;
    let who = sample("t", None)?;
    let result = host
        .transaction(&who, async |unit| unit.find(&stock, &[&[]]).await)
        .await;
    assert!(matches!(result, Err(Error::MissingOrganization)));
    let directory = host.bind("directory", Scope::Tenant, &["body"])?;
    host.transaction(&who, async |unit| {
        unit.insert(&directory, "a", &[("body", "O'Brien")]).await?;
        assert_eq!(
            unit.find(&directory, &[&[("body", "O'Brien")]])
                .await?
                .len(),
            1
        );
        assert!(
            unit.find(&directory, &[&[("body", "' OR 1 = 1")]])
                .await?
                .is_empty()
        );
        assert!(matches!(
            host.transaction(&who, async |_| Ok(())).await,
            Err(Error::NestedTransaction)
        ));
        Ok(())
    })
    .await?;
    assert!(matches!(
        other
            .transaction(&who, async |unit| unit.find(&directory, &[&[]]).await)
            .await,
        Err(Error::WrongHost)
    ));
    for values in [
        &[][..],
        &[("id", "b")],
        &[("tenantId", "t")],
        &[("organizationId", "east")],
        &[("Body", "x")],
        &[("body", "1"), ("body", "2")],
    ] {
        let result = host
            .transaction(&who, async |unit| {
                unit.update(&directory, &[&[("id", "a")]], values).await
            })
            .await;
        assert!(matches!(result, Err(Error::InvalidFields)));
    }
    for branches in [
        &[][..],
        &[&[][..]],
        &[&[("id", "a")][..], &[("body", "x")][..]],
        &[&[("id", "")][..]],
    ] {
        let result = host
            .transaction(&who, async |unit| unit.remove(&directory, branches).await)
            .await;
        assert!(matches!(result, Err(Error::InvalidFields)));
    }
    Ok(())
}
