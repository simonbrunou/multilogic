//! Synchronous UTF-8 calls. Each instance has one buffer. JS writes only
//! into the allocated input and copies the response before the next call.
use std::cell::RefCell;

thread_local! {
    static BUFFER: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
}

#[unsafe(no_mangle)]
pub extern "C" fn reserve(len: usize) -> *mut u8 {
    BUFFER.with_borrow_mut(|bytes| {
        bytes.resize(len, 0);
        bytes.as_mut_ptr()
    })
}

/// Negative lengths carry a UTF-8 error message instead of JSON.
#[unsafe(no_mangle)]
pub extern "C" fn execute() -> i32 {
    BUFFER.with_borrow_mut(|bytes| {
        let (response, sign) = match crate::dispatch(bytes) {
            Ok(data) => (data, 1),
            Err(error) => (error, -1),
        };
        *bytes = response.into_bytes();
        sign * bytes.len() as i32
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn result() -> *const u8 {
    BUFFER.with_borrow(|bytes| bytes.as_ptr())
}
