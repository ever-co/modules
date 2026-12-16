// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Ever Co. LTD

use ever_module_events::*;
use serde::Deserialize;
use serde_json::{Value, json};
use std::task::{Context, Poll, Waker};

type Failure = Box<dyn std::error::Error>;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Vectors {
    metadata: Value,
    rows: Vec<Row>,
    payloads: Vec<Value>,
    limits: Vec<Limit>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Row {
    patch: serde_json::Map<String, Value>,
    valid: bool,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Limit {
    depth: usize,
    width: usize,
    valid: bool,
}

fn cases() -> Result<Vectors, Failure> {
    Ok(serde_json::from_str(include_str!(
        "../../../spec/events/vectors/events.json"
    ))?)
}
fn make(input: Value, payload: &Value) -> Result<DomainEvent, Failure> {
    let metadata: EventMetadata = serde_json::from_value(input)?;
    Ok(DomainEvent::new(metadata, payload)?)
}
#[test]
fn shared_metadata() -> Result<(), Failure> {
    let data = cases()?;
    assert_eq!(data.rows.len(), 86);
    for (index, row) in data.rows.into_iter().enumerate() {
        let mut input = data.metadata.clone();
        input.as_object_mut().ok_or("metadata")?.extend(row.patch);
        let event = make(input.clone(), &Value::Null);
        assert_eq!(event.is_ok(), row.valid, "case {index}");
        if row.valid {
            input["payload"] = Value::Null;
            assert_eq!(serde_json::to_value(event?)?, input, "case {index}");
        }
    }
    for numeric in ["1.0", "1e0"] {
        let mut input = data.metadata.clone();
        input["version"] = serde_json::from_str(numeric)?;
        assert_eq!(make(input, &Value::Null)?.metadata().version, 1);
    }
    Ok(())
}
#[test]
fn shared_payloads_and_snapshots() -> Result<(), Failure> {
    let data = cases()?;
    assert_eq!(data.payloads.len(), 8);
    for payload in data.payloads {
        let event = make(data.metadata.clone(), &payload)?;
        let mut expected = data.metadata.clone();
        expected["payload"] = payload;
        assert_eq!(serde_json::to_value(event)?, expected);
    }
    let mut payload = json!({"a":[true]});
    let event = make(data.metadata, &payload)?;
    payload["a"][0] = Value::Null;
    assert_eq!(event.payload()["a"][0], true);
    Ok(())
}
#[test]
fn shared_budget_counts_root_and_all_containers() -> Result<(), Failure> {
    let data = cases()?;
    let metadata: EventMetadata = serde_json::from_value(data.metadata)?;
    assert_eq!(data.limits.len(), 4);
    for row in data.limits {
        let mut payload = if row.width == 0 {
            Value::Null
        } else {
            Value::Array(vec![Value::Null; row.width])
        };
        for _ in 0..row.depth {
            payload = Value::Array(vec![payload]);
        }
        let result = DomainEvent::new(metadata.clone(), &payload);
        if row.valid {
            result?;
        } else {
            assert_eq!(result, Err(EventError::PayloadLimit));
        }
    }
    let mut mixed = json!({"a":null});
    for _ in 0..64 {
        mixed = Value::Array(vec![mixed]);
    }
    assert_eq!(
        DomainEvent::new(metadata, &mixed),
        Err(EventError::PayloadLimit)
    );
    Ok(())
}

#[derive(Default)]
struct Transaction {
    pending: Vec<DomainEvent>,
}
struct Host;
impl EventOutbox<Transaction> for Host {
    type Error = &'static str;
    fn enqueue<'a>(
        &'a self,
        tx: &'a mut Transaction,
        event: &'a DomainEvent,
    ) -> Delivery<'a, Self::Error> {
        Box::pin(async move {
            tx.pending.push(event.clone());
            Ok(())
        })
    }
}
impl EventPublisher for Host {
    type Error = &'static str;
    fn publish<'a>(&'a self, _: &'a DomainEvent) -> Delivery<'a, Self::Error> {
        Box::pin(async { Err("delivery failed") })
    }
}
impl RealtimePublisher for Host {
    type Error = &'static str;
    fn notify<'a>(&'a self, event: &'a DomainEvent) -> Delivery<'a, Self::Error> {
        Box::pin(async move {
            if event.metadata().scope.tenant_id == "north" {
                Ok(())
            } else {
                Err("scope")
            }
        })
    }
}
fn poll(mut delivery: Delivery<'_, &'static str>) -> Poll<Result<(), &'static str>> {
    delivery
        .as_mut()
        .poll(&mut Context::from_waker(Waker::noop()))
}
#[test]
fn runtime_selected_ports_borrow_host_state_and_return_failures() -> Result<(), Failure> {
    let mut metadata = cases()?.metadata;
    let event = make(metadata.clone(), &Value::Null)?;
    let mut tx = Transaction::default();
    let outbox: &dyn EventOutbox<Transaction, Error = &'static str> = &Host;
    let publisher: &dyn EventPublisher<Error = &'static str> = &Host;
    let realtime: &dyn RealtimePublisher<Error = &'static str> = &Host;
    assert_eq!(poll(outbox.enqueue(&mut tx, &event)), Poll::Ready(Ok(())));
    assert_eq!(tx.pending.as_slice(), std::slice::from_ref(&event));
    assert_eq!(
        poll(publisher.publish(&event)),
        Poll::Ready(Err("delivery failed"))
    );
    assert_eq!(poll(realtime.notify(&event)), Poll::Ready(Ok(())));
    metadata["scope"]["tenantId"] = json!("south");
    let other = make(metadata, &Value::Null)?;
    assert_eq!(poll(realtime.notify(&other)), Poll::Ready(Err("scope")));
    Ok(())
}
