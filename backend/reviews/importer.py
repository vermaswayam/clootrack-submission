"""Validate the whole CSV before writing anything to the database."""
import csv
import io
from datetime import date

from django.conf import settings
from django.db import transaction
from rest_framework.exceptions import ValidationError

from .models import ImportJob, Review

REQUIRED_COLUMNS = {"review_id", "date", "city", "platform", "rating", "review_text"}


def import_csv(upload):
    if upload.size > 10 * 1024 * 1024:
        raise ValidationError("CSV must be smaller than 10 MB.")
    try:
        reader = csv.DictReader(io.StringIO(upload.read().decode("utf-8-sig")), strict=True)
        if not reader.fieldnames or set(reader.fieldnames) != REQUIRED_COLUMNS:
            raise ValidationError("CSV columns must be: review_id,date,city,platform,rating,review_text.")
        rows, seen = [], set()
        for line, row in enumerate(reader, start=2):
            if len(rows) == 1000:
                raise ValidationError("Upload at most 1,000 reviews at a time.")
            if None in row or any(value is None for value in row.values()):
                raise ValidationError(f"Row {line}: wrong number of columns.")
            row = {key: value.strip() for key, value in row.items()}
            for field, limit in [("review_id", 64), ("city", 80), ("platform", 40)]:
                if not row[field] or len(row[field]) > limit:
                    raise ValidationError(f"Row {line}: {field} must contain 1 to {limit} characters.")
            if row["review_id"] in seen:
                raise ValidationError(f"Row {line}: duplicate review_id {row['review_id']}.")
            seen.add(row["review_id"])
            if len(row["review_text"]) > 5000:
                raise ValidationError(f"Row {line}: review_text must be at most 5,000 characters.")
            try:
                row["date"] = date.fromisoformat(row["date"])
                row["rating"] = int(row["rating"])
                if not 1 <= row["rating"] <= 5:
                    raise ValueError
            except ValueError:
                raise ValidationError(f"Row {line}: use YYYY-MM-DD dates and an integer rating from 1 to 5.")
            rows.append(row)
    except (UnicodeDecodeError, csv.Error):
        raise ValidationError("Upload a valid UTF-8 CSV file.")
    if not rows:
        raise ValidationError("The CSV contains no reviews.")
    with transaction.atomic():
        if Review.objects.filter(pk__in=seen).exists():
            raise ValidationError("Some review IDs are already imported. No rows were added.")
        job = ImportJob.objects.create(
            total=len(rows),
            status=ImportJob.Status.QUEUED if settings.LLM_CONFIGURED else ImportJob.Status.WAITING_KEY,
        )
        Review.objects.bulk_create([Review(job=job, **row) for row in rows])
    return job
