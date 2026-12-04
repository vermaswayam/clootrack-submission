from django.urls import path

from . import views

urlpatterns = [
    path("health", views.health),
    path("import", views.import_reviews),
    path("status", views.status),
    path("jobs/<int:job_id>/retry", views.retry_job),
    path("summary", views.summary),
    path("reviews", views.review_list),
    path("export/labels.csv", views.export_labels),
    path("export/summary.csv", views.export_summary),
]
