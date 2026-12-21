use std::io::{self, BufRead};

fn main() -> Result<(), String> {
    for line in io::stdin().lock().lines() {
        let line = line.map_err(|e| e.to_string())?;
        println!("{}", multilogic::dispatch(line.as_bytes())?);
    }
    Ok(())
}
