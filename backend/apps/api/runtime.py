from core.settings import get_settings
from modules.cube_gateway.factory import create_query_service
from modules.cube_gateway.service import CubeQueryService


def get_query_service() -> CubeQueryService:
    return create_query_service(settings=get_settings())
