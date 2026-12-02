from fastapi import Header, HTTPException
from pydantic import BaseModel

from app.config import get_settings


class RequestContext(BaseModel):
    user_id: str
    llm_base_url: str | None = None
    llm_api_key: str | None = None
    llm_model: str | None = None


async def require_context(
    x_user_id: str | None = Header(default=None, alias="X-User-Id"),
    x_llm_base_url: str | None = Header(default=None, alias="X-LLM-Base-Url"),
    x_llm_api_key: str | None = Header(default=None, alias="X-LLM-Api-Key"),
    x_llm_model: str | None = Header(default=None, alias="X-LLM-Model"),
) -> RequestContext:
    if not x_user_id or not x_user_id.strip():
        raise HTTPException(status_code=401, detail="Missing X-User-Id header")
    settings = get_settings()
    if settings.research_offline or settings.public_demo:
        return RequestContext(user_id=x_user_id.strip())
    return RequestContext(
        user_id=x_user_id.strip(),
        llm_base_url=x_llm_base_url.strip() if x_llm_base_url else None,
        llm_api_key=x_llm_api_key.strip() if x_llm_api_key else None,
        llm_model=x_llm_model.strip() if x_llm_model else None,
    )
