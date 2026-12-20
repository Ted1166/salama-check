extern crate alloc;

pub mod logic;

#[cfg(target_arch = "wasm32")]
mod guest {
    use alloc::format;
    use alloc::string::{String, ToString};
    use alloc::vec;
    use alloc::vec::Vec;

    use serde_json::json;

    use super::logic::{self, Record, SalamaError, State};

    wit_bindgen::generate!({
        world: "salama-check",
        path: "wit",
        generate_all,
    });

    use exports::z::salama_check::contracts::{GenericInput, Guest};
    use host::interfaces::{http, kv_store, logging};
    use host::tenant::tenant_context;

    fn map_name(tail: &str) -> String {
        format!("z:{}:{}", hex::encode(tenant_context::tenant_did()), tail)
    }

    fn now() -> u64 {
        tenant_context::cluster_timestamp_secs() as u64
    }

    fn input(req: &GenericInput) -> Result<&[u8], String> {
        req.input
            .as_deref()
            .ok_or_else(|| SalamaError::InvalidInput("missing input".to_string()).to_string())
    }

    fn reply(value: serde_json::Value) -> Result<Vec<u8>, String> {
        serde_json::to_vec(&value).map_err(|e| e.to_string())
    }

    fn load(key: &str) -> Result<Option<Record>, String> {
        match kv_store::get(&map_name(logic::RECORDS_MAP_TAIL), key.as_bytes())? {
            Some(bytes) => serde_json::from_slice(&bytes)
                .map(Some)
                .map_err(|_| SalamaError::CorruptRecord.to_string()),
            None => Ok(None),
        }
    }

    fn save(key: &str, record: &Record) -> Result<(), String> {
        let bytes = serde_json::to_vec(record).map_err(|e| e.to_string())?;
        kv_store::put(&map_name(logic::RECORDS_MAP_TAIL), key.as_bytes(), &bytes)?;
        Ok(())
    }

    fn require(key: &str) -> Result<Record, String> {
        load(key)?.ok_or_else(|| SalamaError::NoRecord.to_string())
    }

    fn subject() -> Result<String, String> {
        logic::caller_key(tenant_context::calling_user_did().as_deref()).map_err(|e| e.to_string())
    }

    fn owner() -> Result<String, String> {
        logic::self_only_key(
            tenant_context::calling_user_did().as_deref(),
            tenant_context::is_delegated(),
        )
        .map_err(|e| e.to_string())
    }

    struct Component;

    impl Guest for Component {
        fn register(req: GenericInput) -> Result<Vec<u8>, String> {
            let key = owner()?;
            let registration =
                logic::parse_registration(input(&req)?).map_err(|e| e.to_string())?;
            let record = logic::new_record(registration, now());
            save(&key, &record)?;
            logging::info("register: record saved")?;
            reply(json!({ "registered": true, "custom": { "op": "register" } }))
        }

        fn checkin(_req: GenericInput) -> Result<Vec<u8>, String> {
            let key = subject()?;
            let mut record = require(&key)?;
            let at = now();
            logic::apply_checkin(&mut record, at);
            save(&key, &record)?;
            reply(json!({
                "state": State::Ok.as_str(),
                "seconds_until_due": logic::seconds_until_due(&record, at),
                "custom": { "op": "checkin" },
            }))
        }

        fn status(_req: GenericInput) -> Result<Vec<u8>, String> {
            let key = subject()?;
            let at = now();
            match load(&key)? {
                None => reply(json!({ "state": "unregistered", "custom": { "op": "status" } })),
                Some(record) => reply(json!({
                    "state": logic::state(&record, at).as_str(),
                    "seconds_until_due": logic::seconds_until_due(&record, at),
                    "interval_hours": record.interval_hours,
                    "grace_hours": record.grace_hours,
                    "last_checkin": record.last_checkin,
                    "contacts": record.contacts.len(),
                    "link_code": record.link_code,
                    "custom": { "op": "status" },
                })),
            }
        }

        fn link(req: GenericInput) -> Result<Vec<u8>, String> {
            let key = owner()?;
            let code = logic::parse_link(input(&req)?).map_err(|e| e.to_string())?;
            let mut record = require(&key)?;
            record.link_code = code;
            save(&key, &record)?;
            reply(json!({ "linked": true, "custom": { "op": "link" } }))
        }

        fn alert(_req: GenericInput) -> Result<Vec<u8>, String> {
            let key = subject()?;
            let at = now();
            let mut record = require(&key)?;
            let current = logic::state(&record, at);
            if current != State::Due {
                return reply(json!({
                    "sent": 0,
                    "state": current.as_str(),
                    "custom": { "op": "alert", "sent": "0" },
                }));
            }

            let config_bytes =
                kv_store::get(&map_name(logic::SECRETS_MAP_TAIL), logic::SECRETS_KEY.as_bytes())?
                    .ok_or_else(|| SalamaError::NotConfigured.to_string())?;
            let config = logic::parse_sms_config(&config_bytes).map_err(|e| e.to_string())?;

            let message = logic::sms_body(&record, at);
            let phones: Vec<&str> = record.contacts.iter().map(|c| c.phone.as_str()).collect();
            let mut body = json!({
                "username": config.username,
                "to": phones,
                "message": message,
            });
            if let Some(sender) = config.sender.as_deref() {
                body["from"] = json!(sender);
            }
            let payload = serde_json::to_vec(&body).map_err(|e| e.to_string())?;

            let request = http::Request {
                method: http::Verb::Post,
                url: format!("https://{}{}", config.host, config.path),
                headers: Some(vec![
                    ("apiKey".to_string(), config.api_key.clone()),
                    ("Accept".to_string(), "application/json".to_string()),
                    (
                        "Content-Type".to_string(),
                        "application/json".to_string(),
                    ),
                ]),
                payload: Some(payload),
            };
            let response = http::call(&request).map_err(|e| {
                let detail = format!("{:?}", e);
                let kind: String = detail
                    .to_lowercase()
                    .chars()
                    .map(|c| if c.is_ascii_alphanumeric() { c } else { '_' })
                    .take(56)
                    .collect();
                let shown: String = detail.chars().take(120).collect();
                format!("T3N_ERROR[sms_{}]: {}", kind, shown)
            })?;
            let status = response.code as u32;
            if !(200..300).contains(&status) {
                return Err(format!("T3N_ERROR[sms_status_{}]: sms provider returned status {}", status, status));
            }

            record.alerted_at = at;
            save(&key, &record)?;
            logging::info("alert: contacts notified")?;
            let sent = record.contacts.len();
            reply(json!({
                "sent": sent,
                "state": State::Alerted.as_str(),
                "custom": { "op": "alert", "sent": sent.to_string() },
            }))
        }

        fn forget(_req: GenericInput) -> Result<Vec<u8>, String> {
            let key = owner()?;
            let deleted = kv_store::delete(&map_name(logic::RECORDS_MAP_TAIL), key.as_bytes())?;
            logging::info("forget: record deleted")?;
            reply(json!({ "deleted": deleted, "custom": { "op": "forget" } }))
        }
    }

    export!(Component);
}
