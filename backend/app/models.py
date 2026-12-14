from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field


class Doc(BaseModel):
    id: str
    name: str
    size: int
    pages: int
    chunks: int
    createdAt: str
    mime: str
    file: str
    skippedPages: int | None = None


class Chunk(BaseModel):
    id: str
    doc_id: str
    doc_name: str
    page: int
    index: int
    text: str


class Source(BaseModel):
    n: int
    chunkId: str
    docId: str
    docName: str
    page: int
    text: str
    score: float


class TraceStep(BaseModel):
    step: str
    detail: str


class AgentEvent(BaseModel):
    type: Literal["status", "trace", "sources", "token", "done", "error", "chat"]
    text: str | None = None
    step: str | None = None
    detail: str | None = None
    sources: list[Source] | None = None
    mode: Literal["llm", "demo"] | None = None
    rounds: int | None = None
    message: str | None = None
    chatId: str | None = None
    title: str | None = None


class DocumentPage(BaseModel):
    page: int
    chunks: int
    excerpt: str


class DocumentDetail(BaseModel):
    doc: Doc
    pages: list[DocumentPage]


class ChatMessage(BaseModel):
    role: Literal["user", "assistant"]
    content: str


class StoredChatMessage(BaseModel):
    id: str
    chatId: str
    role: Literal["user", "assistant"]
    content: str
    sources: list[Source] | None = None
    trace: list[TraceStep] | None = None
    mode: Literal["llm", "demo"] | None = None
    error: bool = False
    createdAt: str


class ChatSession(BaseModel):
    id: str
    title: str
    createdAt: str
    updatedAt: str
    messageCount: int = 0
    preview: str | None = None


class ChatDetail(ChatSession):
    messages: list[StoredChatMessage] = Field(default_factory=list)


class ChatRequest(BaseModel):
    question: str
    history: list[ChatMessage] = Field(default_factory=list)
    chatId: str | None = None


class UploadResponse(BaseModel):
    docs: list[Doc]
    errors: list[str]
    warnings: list[str]
    documentCount: int
    limits: dict[str, int]
