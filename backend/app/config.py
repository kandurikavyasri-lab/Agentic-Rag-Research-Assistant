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
    embedding_backend: Literal["sentence-transformers", "hash"] = Field(
        default="sentence-transformers",
        validation_alias=AliasChoices("AGENT_RAG_EMBEDDING_BACKEND", "EMBEDDING_BACKEND"),
    )
    embedding_model: str = Field(
        default="sentence-transformers/all-MiniLM-L6-v2",
        validation_alias=AliasChoices("AGENT_RAG_EMBEDDING_MODEL", "EMBEDDING_MODEL"),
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
    max_rounds: int = Field(default=2, validation_alias=AliasChoices("MAX_ROUNDS", "AGENT_RAG_MAX_ROUNDS"))
    max_file_mb: int = Field(default=32, validation_alias=AliasChoices("MAX_FILE_MB", "AGENT_RAG_MAX_FILE_MB"))
    max_files_per_upload: int = Field(
        default=20,
        validation_alias=AliasChoices("MAX_FILES_PER_UPLOAD", "AGENT_RAG_MAX_FILES_PER_UPLOAD"),
    )

    llm_api_key: str = Field(
        default="",
        validation_alias=AliasChoices("LLM_API_KEY", "OPENAI_API_KEY"),
    )
    llm_base_url: str = Field(
        default="https://api.openai.com/v1",
        validation_alias=AliasChoices("LLM_BASE_URL", "OPENAI_BASE_URL"),
    )
    llm_model: str = Field(
        default="gpt-4o-mini",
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
        return bool(self.llm_api_key.strip())

    @property
    def allowed_origins(self) -> list[str]:
        return [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]

    def resolved_data_dir(self) -> Path:
        path = Path(self.data_dir)
        if not path.is_absolute():
            path = BACKEND_DIR / path
        return path.resolve()


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()
