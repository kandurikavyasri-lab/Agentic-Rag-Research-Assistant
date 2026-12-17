from __future__ import annotations

from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import AliasChoices, Field
from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parents[1]
PROJECT_DIR = BACKEND_DIR.parent


def _clamp(value: float, low: float, high: float) -> float:
    return min(high, max(low, value))


class Settings(BaseSettings):
    """Application settings.

    The defaults keep the project self-contained. Put secrets in backend/.env
    (or the existing project .env.local); never commit them.
    """

    model_config = SettingsConfigDict(
        env_file=(BACKEND_DIR / ".env", PROJECT_DIR / ".env.local"),
        env_file_encoding="utf-8",
        extra="ignore",
        populate_by_name=True,
    )

    data_dir: Path = Field(
        default=BACKEND_DIR / "data",
        validation_alias=AliasChoices("AGENT_RAG_DATA_DIR", "DATA_DIR"),
    )
    embedding_backend: Literal["gemini", "sentence-transformers", "hash"] = Field(
        default="gemini",
        validation_alias=AliasChoices("AGENT_RAG_EMBEDDING_BACKEND", "EMBEDDING_BACKEND"),
    )
    embedding_model: str = Field(
        default="gemini-embedding-001",
        validation_alias=AliasChoices("AGENT_RAG_EMBEDDING_MODEL", "EMBEDDING_MODEL"),
    )
    embedding_dimensions: int = Field(
        default=768,
        validation_alias=AliasChoices("AGENT_RAG_EMBEDDING_DIMENSIONS", "EMBEDDING_DIMENSIONS"),
    )
    embedding_base_url: str = Field(
        default="",
        validation_alias=AliasChoices("AGENT_RAG_EMBEDDING_BASE_URL", "GEMINI_EMBEDDING_BASE_URL"),
    )
    embedding_batch_size: int = Field(
        default=64,
        validation_alias=AliasChoices("AGENT_RAG_EMBEDDING_BATCH_SIZE", "EMBEDDING_BATCH_SIZE"),
    )
    chroma_collection: str = Field(
        default="agent-rag",
        validation_alias=AliasChoices("AGENT_RAG_CHROMA_COLLECTION", "CHROMA_COLLECTION"),
    )

    top_k: int = Field(default=8, validation_alias=AliasChoices("RETRIEVE_TOP_K", "AGENT_RAG_TOP_K"))
    dense_weight: float = Field(default=0.6, validation_alias=AliasChoices("HYBRID_DENSE_WEIGHT", "AGENT_RAG_DENSE_WEIGHT"))
    lexical_weight: float = Field(default=0.4, validation_alias=AliasChoices("HYBRID_LEXICAL_WEIGHT", "AGENT_RAG_LEXICAL_WEIGHT"))
    relevance_threshold: float = Field(
        default=0.45,
        validation_alias=AliasChoices("RELEVANCE_THRESHOLD", "AGENT_RAG_RELEVANCE_THRESHOLD"),
    )
    max_rounds: int = Field(default=1, validation_alias=AliasChoices("MAX_ROUNDS", "AGENT_RAG_MAX_ROUNDS"))
    max_file_mb: int = Field(default=32, validation_alias=AliasChoices("MAX_FILE_MB", "AGENT_RAG_MAX_FILE_MB"))
    max_files_per_upload: int = Field(
        default=20,
        validation_alias=AliasChoices("MAX_FILES_PER_UPLOAD", "AGENT_RAG_MAX_FILES_PER_UPLOAD"),
    )

    llm_provider: str = Field(
        default="openrouter",
        validation_alias=AliasChoices("LLM_PROVIDER", "AGENT_RAG_LLM_PROVIDER"),
    )
    llm_api_key: str = Field(
        default="",
        validation_alias=AliasChoices("LLM_API_KEY", "OPENAI_API_KEY"),
    )
    llm_base_url: str = Field(
        default="https://openrouter.ai/api/v1",
        validation_alias=AliasChoices("LLM_BASE_URL", "OPENAI_BASE_URL"),
    )
    llm_model: str = Field(
        default="meta-llama/llama-3.1-8b-instruct:free",
        validation_alias=AliasChoices("LLM_MODEL", "CHAT_MODEL"),
    )
    llm_temperature: float = Field(
        default=0.2,
        validation_alias=AliasChoices("LLM_TEMPERATURE", "AGENT_RAG_LLM_TEMPERATURE"),
    )

    cors_origins: str = Field(
        default="http://localhost:5173,http://127.0.0.1:5173",
        validation_alias=AliasChoices("CORS_ORIGINS", "AGENT_RAG_CORS_ORIGINS"),
    )

    mysql_host: str = Field(default="127.0.0.1", validation_alias="MYSQL_HOST")
    mysql_port: int = Field(default=3306, validation_alias="MYSQL_PORT")
    mysql_user: str = Field(default="root", validation_alias="MYSQL_USER")
    mysql_password: str = Field(default="root", validation_alias="MYSQL_PASSWORD")
    mysql_database: str = Field(default="agent_rag", validation_alias="MYSQL_DATABASE")

    # ---- Authentication / session security ---------------------------------
    # In production set AUTH_SECRET to a long random value (openssl rand -hex 32),
    # COOKIE_SECURE=true and PUBLIC_BASE_URL/API_BASE_URL to the real HTTPS URLs.
    auth_secret: str = Field(
        default="dev-only-change-me-agent-rag-secret",
        validation_alias=AliasChoices("AUTH_SECRET", "AGENT_RAG_AUTH_SECRET"),
    )
    public_base_url: str = Field(default="http://localhost:5173", validation_alias="PUBLIC_BASE_URL")
    api_base_url: str = Field(default="http://127.0.0.1:8000", validation_alias="API_BASE_URL")
    cookie_secure: bool = Field(default=False, validation_alias="COOKIE_SECURE")
    cookie_domain: str = Field(default="", validation_alias="COOKIE_DOMAIN")
    session_ttl_hours: int = Field(default=24 * 7, validation_alias="SESSION_TTL_HOURS")
    session_idle_timeout_minutes: int = Field(default=120, validation_alias="SESSION_IDLE_MINUTES")
    require_email_verification: bool = Field(
        default=False, validation_alias="REQUIRE_EMAIL_VERIFICATION"
    )
    verification_ttl_hours: int = Field(default=24, validation_alias="VERIFICATION_TTL_HOURS")
    reset_ttl_minutes: int = Field(default=30, validation_alias="RESET_TTL_MINUTES")
    auth_rate_limit: int = Field(default=12, validation_alias="AUTH_RATE_LIMIT")
    auth_rate_window_seconds: int = Field(default=300, validation_alias="AUTH_RATE_WINDOW_SECONDS")
    api_rate_limit: int = Field(default=300, validation_alias="API_RATE_LIMIT")
    api_rate_window_seconds: int = Field(default=60, validation_alias="API_RATE_WINDOW_SECONDS")
    google_client_id: str = Field(default="", validation_alias="GOOGLE_CLIENT_ID")
    google_client_secret: str = Field(default="", validation_alias="GOOGLE_CLIENT_SECRET")
    smtp_host: str = Field(default="", validation_alias="SMTP_HOST")
    smtp_port: int = Field(default=587, validation_alias="SMTP_PORT")
    smtp_user: str = Field(default="", validation_alias="SMTP_USER")
    smtp_password: str = Field(default="", validation_alias="SMTP_PASSWORD")
    smtp_from: str = Field(default="", validation_alias="SMTP_FROM")
    smtp_use_tls: bool = Field(default=True, validation_alias="SMTP_USE_TLS")
    # Never enable in production: echoes verification/reset tokens in API replies.
    dev_echo_auth_tokens: bool = Field(default=False, validation_alias="DEV_ECHO_AUTH_TOKENS")

    @property
    def max_file_bytes(self) -> int:
        return self.max_file_mb * 1024 * 1024

    @property
    def top_k_value(self) -> int:
        return max(1, min(20, int(self.top_k)))

    @property
    def max_rounds_value(self) -> int:
        return max(1, min(5, int(self.max_rounds)))

    @property
    def max_files_value(self) -> int:
        return max(1, min(50, int(self.max_files_per_upload)))

    @property
    def threshold(self) -> float:
        return _clamp(float(self.relevance_threshold), 0.1, 0.95)

    @property
    def weights(self) -> tuple[float, float]:
        dense = max(0.0, float(self.dense_weight))
        lexical = max(0.0, float(self.lexical_weight))
        total = dense + lexical
        if total <= 0:
            return 0.6, 0.4
        return dense / total, lexical / total

    @property
    def llm_enabled(self) -> bool:
        # Ollama local can run without an API key.
        if self.llm_provider.strip().lower() == "ollama":
            return bool(self.llm_base_url.strip() and self.llm_model.strip())
        return bool(self.llm_api_key.strip())

    @property
    def embedding_api_base(self) -> str:
        """Base URL for the Gemini generate/embed REST API."""
        configured = self.embedding_base_url.strip().rstrip("/")
        if configured:
            return configured
        llm_base = self.llm_base_url.strip().rstrip("/")
        if "generativelanguage.googleapis.com" in llm_base:
            if llm_base.endswith("/v1beta/openai"):
                return llm_base[: -len("/openai")]
            if "/v1beta" in llm_base:
                return llm_base[: llm_base.index("/v1beta") + len("/v1beta")]
        return "https://generativelanguage.googleapis.com/v1beta"

    @property
    def embedding_batch_size_value(self) -> int:
        return max(1, min(100, int(self.embedding_batch_size)))

    @property
    def allowed_origins(self) -> list[str]:
        return [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]

    @property
    def google_enabled(self) -> bool:
        return bool(self.google_client_id.strip() and self.google_client_secret.strip())

    @property
    def smtp_enabled(self) -> bool:
        return bool(self.smtp_host.strip() and self.smtp_from.strip())

    def resolved_data_dir(self) -> Path:
        path = Path(self.data_dir)
        if not path.is_absolute():
            path = BACKEND_DIR / path
        return path.resolve()


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()
