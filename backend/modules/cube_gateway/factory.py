from contracts.errors import ErrorCode, InvalidRequestError
from core.settings import Settings
from modules.cube_gateway.service import CubeQueryService


def create_query_service(*, settings: Settings) -> CubeQueryService:
    if len(settings.cube_api_secret.encode()) < 32:
        raise InvalidRequestError(
            "Cube 语义引擎需要至少 32 字节的 CUBEJS_API_SECRET", code=ErrorCode.INVALID_CONFIG
        )
    return CubeQueryService(settings=settings)
