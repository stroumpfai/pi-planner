"""What carrying a feature to a later PI, or deleting it, would touch.

Both are read before the write, so the person (or agent) sees what goes and what
stays. One definition serves the board's dialogs and the MCP tools:

- a story is **planned** when it sits on a card in its PI — placed in a sprint
  or held by a group. A planned story stays where it is planned; it is carried
  only by dragging its card, never with its feature.
- of the rest, the **unfinished** ones (not in a done-category State) are
  proposed for carrying; a done one can still be picked by hand.
"""

from collections.abc import Sequence

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.models.feature import Feature
from app.models.group import Group
from app.models.pbi import PBI
from app.models.pi import PI
from app.schemas.feature import (
    CarryStory,
    DeletedFeature,
    FeatureCarryPlan,
    FeatureDeletionPreview,
    FeatureStory,
)
from app.services.completion import is_done
from app.services.feature_delete import plan_feature_deletion


async def stories_of(db: AsyncSession, feature_ids: Sequence[str]) -> dict[str, list[FeatureStory]]:
    """Each feature's stories in user-id order, with where they are planned."""
    if not feature_ids:
        return {}
    pbis = (await db.execute(
        select(PBI)
        .where(PBI.parent_feature_system_id.in_(feature_ids))
        .options(selectinload(PBI.state))
    )).scalars().all()
    group_ids = {p.group_id for p in pbis if p.group_id}
    groups = {
        g.system_id: g
        for g in (await db.execute(select(Group).where(Group.system_id.in_(group_ids)))).scalars().all()
    } if group_ids else {}

    by_feature: dict[str, list[FeatureStory]] = {fid: [] for fid in feature_ids}
    ordered = sorted(pbis, key=lambda p: (p.user_id is None, p.user_id or 0, p.title.lower()))
    for pbi in ordered:
        group = groups.get(pbi.group_id) if pbi.group_id else None
        by_feature[pbi.parent_feature_system_id].append(FeatureStory(
            system_id=pbi.system_id,
            id=pbi.user_id,
            title=pbi.title,
            item_type="bug" if pbi.item_type == "bug" else "story",
            state=pbi.state.value if pbi.state else None,
            done=is_done(pbi.state),
            planned=pbi.group_id is not None,
            sprint_index=group.sprint_index if group else None,
            group_name=group.name if group and not group.is_implicit else None,
        ))
    return by_feature


async def carry_plan(db: AsyncSession, feature: Feature) -> FeatureCarryPlan:
    stories = (await stories_of(db, [feature.system_id]))[feature.system_id]
    return FeatureCarryPlan(
        feature_system_id=feature.system_id,
        pi_id=feature.pi_id,
        stories=[
            CarryStory(**s.model_dump(), carry=not s.planned and not s.done)
            for s in stories
        ],
    )


async def deletion_preview(db: AsyncSession, feature_id: str) -> FeatureDeletionPreview:
    planned = await plan_feature_deletion(db, [feature_id])
    features = {
        f.system_id: f
        for f in (await db.execute(
            select(Feature).where(Feature.system_id.in_(planned.feature_ids))
        )).scalars().all()
    }
    pi_ids = {f.pi_id for f in features.values() if f.pi_id}
    pi_names = {
        p.system_id: p.name
        for p in (await db.execute(select(PI).where(PI.system_id.in_(pi_ids)))).scalars().all()
    } if pi_ids else {}
    stories = await stories_of(db, planned.feature_ids)

    def described(feature: Feature) -> DeletedFeature:
        pi_id = feature.pi_id
        return DeletedFeature(
            system_id=feature.system_id,
            id=feature.user_id,
            title=feature.title,
            pi_id=pi_id,
            pi_name=pi_names.get(pi_id) if pi_id else None,
            is_continuation=feature.system_id != feature_id,
            stories=stories.get(feature.system_id, []),
        )

    return FeatureDeletionPreview(
        features=[described(features[fid]) for fid in planned.feature_ids if fid in features],
        story_count=len(planned.pbis),
        group_count=len(planned.group_ids),
    )
