"""Stage 5, Gate 2. Writes the contact sheet and stops the run until the owner has accepted
exactly these images."""

from __future__ import annotations

from vidforge.pipeline import PipelineError, PipelinePaused, RunContext


class ReviewNeeded(PipelinePaused):
    """The images exist but the owner has not accepted them (or one changed since)."""


def run(ctx: RunContext) -> None:
    from vidforge import review

    ctx.require_approved()
    try:
        review.images_key(ctx)
    except review.ImagesMissing as exc:
        raise PipelineError(f"{exc}; run the images stage first") from exc
    review.write_review(ctx)
    page = ctx.project.dir / review.REVIEW_FILE
    if review.is_accepted(ctx):
        ctx.log("  review: images accepted")
        return
    raise ReviewNeeded(
        f"Gate 2: review the images in {page}, regenerate weak scenes with "
        f"`vf regen-image {ctx.project.id} <scene>`, then run `vf accept-images {ctx.project.id}`"
    )
