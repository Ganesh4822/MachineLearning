use thiserror::Error;

#[derive(Debug, Error)]
pub enum Error {
    #[error("database error: {0}")]
    Db(#[from] rusqlite::Error),
    #[error("i/o error: {0}")]
    Io(#[from] std::io::Error),
    #[error("library database is newer than this app (schema {found}, supported {supported})")]
    SchemaTooNew { found: i64, supported: i64 },
    #[error("unknown sync id {0}")]
    UnknownSync(i64),
    #[error("no photo with key {0}")]
    UnknownAsset(String),
    #[error("no person with id {0}")]
    UnknownPerson(i64),
    #[error("no face with id {0}")]
    UnknownFace(i64),
}

pub type Result<T> = std::result::Result<T, Error>;
