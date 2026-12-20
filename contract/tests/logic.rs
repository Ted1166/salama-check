use salama_check::logic::*;

fn registration(interval: u32, grace: u32) -> String {
    format!(
        r#"{{"display_name":"Amina","contacts":[{{"name":"Brother","phone":"+254700000001"}}],"note":"Riding to Kisii","interval_hours":{},"grace_hours":{}}}"#,
        interval, grace
    )
}

fn record_at(now: u64) -> Record {
    let reg = parse_registration(registration(24, 6).as_bytes()).unwrap();
    new_record(reg, now)
}

#[test]
fn accepts_valid_registration() {
    assert!(parse_registration(registration(24, 6).as_bytes()).is_ok());
}

#[test]
fn rejects_bad_phone() {
    let raw = r#"{"display_name":"A","contacts":[{"name":"B","phone":"0700000001"}],"interval_hours":24,"grace_hours":6}"#;
    assert!(parse_registration(raw.as_bytes()).is_err());
}

#[test]
fn rejects_empty_contacts_and_unknown_fields() {
    let none = r#"{"display_name":"A","contacts":[],"interval_hours":24,"grace_hours":6}"#;
    assert!(parse_registration(none.as_bytes()).is_err());
    let extra = r#"{"display_name":"A","contacts":[{"name":"B","phone":"+254700000001"}],"interval_hours":24,"grace_hours":6,"x":1}"#;
    assert!(parse_registration(extra.as_bytes()).is_err());
}

#[test]
fn rejects_out_of_range_timing() {
    assert!(parse_registration(registration(2, 6).as_bytes()).is_err());
    assert!(parse_registration(registration(24, 0).as_bytes()).is_err());
    assert!(parse_registration(registration(100, 6).as_bytes()).is_err());
}

#[test]
fn state_moves_from_ok_to_due_to_alerted() {
    let mut record = record_at(1_000);
    let limit = deadline(&record);
    assert_eq!(state(&record, limit), State::Ok);
    assert_eq!(state(&record, limit + 1), State::Due);
    record.alerted_at = limit + 5;
    assert_eq!(state(&record, limit + 10), State::Alerted);
}

#[test]
fn checkin_resets_alert() {
    let mut record = record_at(1_000);
    record.alerted_at = 999_999;
    apply_checkin(&mut record, 2_000_000);
    assert_eq!(record.alerted_at, 0);
    assert_eq!(state(&record, 2_000_001), State::Ok);
}

#[test]
fn self_only_blocks_delegated_calls() {
    assert!(self_only_key(Some(&b"did:t3n:abc"[..]), true).is_err());
    assert!(self_only_key(Some(&b"did:t3n:abc"[..]), false).is_ok());
    assert!(caller_key(None).is_err());
}

#[test]
fn form_body_encodes_reserved_characters() {
    let body = form_body(&[("to", "+254700000001,+254700000002"), ("message", "a b&c")]);
    assert_eq!(
        body,
        "to=%2B254700000001%2C%2B254700000002&message=a%20b%26c"
    );
}

#[test]
fn sms_body_is_bounded_and_includes_note() {
    let record = record_at(0);
    let text = sms_body(&record, 30 * 3600);
    assert!(text.contains("30 hours"));
    assert!(text.contains("Riding to Kisii"));
    assert!(text.chars().count() <= 400);
}

#[test]
fn link_code_must_be_short_and_alphanumeric() {
    assert!(parse_link(br#"{"code":"abc12345"}"#).is_ok());
    assert!(parse_link(br#"{"code":"ab"}"#).is_err());
    assert!(parse_link(br#"{"code":"abc 12345"}"#).is_err());
    assert!(parse_link(br#"{"code":"abc12345","x":1}"#).is_err());
}

#[test]
fn new_record_has_no_link() {
    assert!(record_at(5).link_code.is_empty());
}
