//! Windows gives a program's main thread 1 MB of stack; the debug build, which `cargo test` runs,
//! must start in that too. Measured here where the shell can set the limit.
#![cfg(unix)]

use std::process::Command;

#[test]
fn starts_within_the_stack_windows_gives() {
    let out = Command::new("sh").args(["-c", r#"ulimit -s 1024 && exec "$0" --help"#, env!("CARGO_BIN_EXE_nexttodo")]).output().unwrap();
    assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));
}
