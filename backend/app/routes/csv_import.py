from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_session
from app.middleware.deps import require_edit_lock
from app.models.project import Project
from app.models.user import User
from app.schemas.csv_import import CsvImportRequest, CsvImportResult
from app.services.csv_import import AdoColumns, execute_import

router = APIRouter(tags=["import"])


@router.post("/api/v1/projects/{project_id}/import/csv")
async def import_csv(
    project_id: str,
    body: CsvImportRequest,
    db: Annotated[AsyncSession, Depends(get_session)],
    current_user: Annotated[User, Depends(require_edit_lock)],
    dry_run: Annotated[bool, Query(
        description="Run the import and roll it back, returning the plan it would carry out.",
    )] = False,
) -> CsvImportResult:
    if not await db.get(Project, project_id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Project not found")
    return await execute_import(
        db, project_id, body.rows, body.removals, body.has_state_column,
        body.apply_reparenting, body.apply_type_changes,
        current_user.username, dry_run,
        has_completion_columns=body.has_completion_columns,
        has_iteration_column=body.has_iteration_column,
        apply_iterations=body.apply_iterations,
        epic_ids=body.epic_ids,
        removed_feature_ids=body.removed_feature_ids,
        ado_columns=AdoColumns(
            area_path=body.has_area_path_column,
            committed=body.has_committed_column,
            state_change_date=body.has_state_change_date_column,
        ),
    )
