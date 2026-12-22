/**
 * Every place one table's row points at another table's row.
 *
 * The schema declares no foreign keys, so the database itself does not stop a row from pointing at
 * something that no longer exists. This list is the written-down version of those links. It drives
 * the orphan check (orphans.ts) and is the starting point for adding real foreign keys: a link can
 * only become a foreign key once the check finds no orphans for it.
 *
 * `when` limits a link to rows of one kind, for columns whose target depends on a type column.
 */
export type Relation = {
  table: string;
  column: string;
  parent: string;
  /** The parent's key column. Defaults to "id". */
  parentColumn?: string;
  when?: { column: string; equals: string };
};

const to =
  (parent: string) =>
  (...refs: string[]): Relation[] =>
    refs.map(ref => {
      const [table, column] = ref.split(".");
      return { table, column, parent };
    });

export const RELATIONS: Relation[] = [
  ...to("safety_forms")("safety_form_signatures.formId"),
  ...to("projects")(
    "crew_roster.projectId",
    "manpower_needs.projectId",
    "activities.projectId",
    "agent_items.projectId",
    "agent_job_mutes.projectId",
    "assistant_memories.projectId",
    "baselines.projectId",
    "comments.projectId",
    "daily_ai_drafts.projectId",
    "daily_report_progress.projectId",
    "daily_reports.projectId",
    "deliveries.projectId",
    "safety_forms.projectId",
    "documents.projectId",
    "document_folders.projectId",
    "calendar_subscriptions.projectId",
    "calendar_events.projectId",
    "drawing_marks.projectId",
    "drawing_reviews.projectId",
    "drawing_set_issues.projectId",
    "drawing_sets.projectId",
    "drawing_sheets.projectId",
    "drawing_title_blocks.projectId",
    "equipment_bookings.projectId",
    "expenses.projectId",
    "lift_plans.projectId",
    "model_import_elements.projectId",
    "model_imports.projectId",
    "model_jobs.projectId",
    "model_reads.projectId",
    "model_workspace_events.projectId",
    "model_workspace_pieces.projectId",
    "model_workspace_receipts.projectId",
    "pay_apps.projectId",
    "procore_links.projectId",
    "procore_records.projectId",
    "production_events.projectId",
    "project_companies.projectId",
    "project_snapshots.projectId",
    "readiness_records.projectId",
    "sequence_releases.projectId",
    "sov_lines.projectId",
    "task_gates.projectId",
    "tasks.projectId",
    "tenant_invitations.projectId",
    "time_entries.projectId",
    "user_notes.projectId",
    "wf_items.projectId"
  ),
  ...to("users")(
    "certifications.userId",
    "safety_forms.leaderId",
    "safety_form_signatures.userId",
    "oauth_connections.userId",
    "oauth_states.userId",
    "calendar_subscriptions.userId",
    "calendar_events.userId",
    "crew_roster.userId",
    "crew_roster.createdBy",
    "crews.leadUserId",
    "crews.createdBy",
    "crew_members.userId",
    "manpower_needs.updatedBy",
    "manpower_out.userId",
    "manpower_out.createdBy",
    "activities.userId",
    "agent_items.decidedBy",
    "agent_items.ownerUserId",
    "agent_items.assignedUserId",
    "agent_items.assignedBy",
    "agent_rule_settings.updatedBy",
    "agent_rule_changes.userId",
    "agent_job_mutes.mutedBy",
    "agent_events.userId",
    "api_tokens.userId",
    "assistant_jobs.userId",
    "assistant_memories.ownerUserId",
    "assistant_usage.userId",
    "comments.userId",
    "daily_ai_drafts.userId",
    "daily_report_crew.userId",
    "daily_report_postings.actorId",
    "daily_reports.foremanId",
    "dashboards.ownerId",
    "drawing_reviews.userId",
    "expenses.userId",
    "expense_reports.userId",
    "expense_reports.paidBy",
    "followers.userId",
    "notifications.userId",
    "offline_operation_receipts.userId",
    "projects.managerId",
    "procore_connections.userId",
    "procore_links.linkedByUserId",
    "procore_oauth_states.userId",
    "push_subscriptions.userId",
    "report_schedule_receipts.userId",
    "report_schedules.ownerId",
    "report_snapshots.userId",
    "report_stars.userId",
    "reports.ownerId",
    "role_assignments.userId",
    "sequence_releases.releasedByUserId",
    "saved_views.ownerId",
    "task_assignments.userId",
    "time_entries.userId",
    "user_notes.userId",
    "user_prefs.userId",
    "users.supervisorId",
    "wf_events.userId",
    "wf_items.assigneeId",
    "wf_items.requestorId"
  ),
  ...to("tasks")(
    "safety_forms.taskId",
    "checklist_items.taskId",
    "daily_report_crew.taskId",
    "daily_report_progress.taskId",
    "deliveries.sequenceTaskId",
    "drawing_sheets.sequenceTaskId",
    "equipment_bookings.taskId",
    "production_events.taskId",
    "sequence_releases.sequenceTaskId",
    "task_assignments.taskId",
    "task_dependencies.predecessorId",
    "task_dependencies.successorId",
    "task_gates.taskId",
    "tasks.parentId",
    "time_entries.taskId",
    "wf_items.linkedTaskId"
  ),
  ...to("daily_reports")(
    "daily_ai_drafts.reportId",
    "daily_report_crew.reportId",
    "daily_report_equipment.reportId",
    "daily_report_postings.reportId",
    "daily_report_progress.reportId",
    "production_events.reportId"
  ),
  ...to("daily_report_postings")("daily_report_postings.reversesId"),
  ...to("production_events")("daily_report_progress.productionEventId"),
  ...to("reports")(
    "report_schedules.reportId",
    "report_snapshots.reportId",
    "report_stars.reportId"
  ),
  ...to("report_schedules")(
    "report_schedule_runs.scheduleId",
    "report_snapshots.scheduleId"
  ),
  ...to("report_schedule_runs")("report_schedule_receipts.runId"),
  ...to("report_snapshots")("report_schedule_receipts.snapshotId"),
  ...to("notifications")("report_schedule_receipts.notificationId"),
  ...to("drawing_sets")("drawing_set_issues.setId", "drawing_sheets.setId"),
  ...to("drawing_sheets")(
    "drawing_marks.sheetId",
    "drawing_revisions.sheetId",
    "drawing_scales.sheetId",
    "model_reads.sheetId"
  ),
  ...to("documents")("document_versions.documentId"),
  ...to("document_folders")("documents.folderId", "document_folders.parentId"),
  ...to("model_imports")("model_import_elements.importId"),
  ...to("pay_apps")("pay_app_lines.payAppId"),
  ...to("sov_lines")("pay_app_lines.sovLineId"),
  ...to("baselines")("projects.activeBaselineId"),
  ...to("workspaces")("projects.workspaceId"),
  ...to("calendars")(
    "calendar_exceptions.calendarId",
    "projects.calendarId",
    "users.calendarId"
  ),
  ...to("companies")(
    "contacts.companyId",
    "deliveries.fabricatorCompanyId",
    "equipment.vendorCompanyId",
    "project_companies.companyId"
  ),
  ...to("equipment")(
    "daily_report_equipment.equipmentId",
    "equipment_bookings.equipmentId",
    "task_assignments.equipmentId"
  ),
  ...to("companies")("task_assignments.companyId"),
  ...to("crews")("crew_members.crewId", "task_assignments.crewId"),
  ...to("job_roles")(
    "daily_report_crew.jobRoleId",
    "task_assignments.jobRoleId",
    "users.jobRoleId"
  ),
  ...to("expense_codes")("expenses.expenseCodeId"),
  ...to("expense_reports")("expenses.reportId"),
  ...to("time_codes")("time_entries.timeCodeId"),
  ...to("security_roles")("role_assignments.roleId", "role_privileges.roleId"),
  ...to("custom_field_defs")("custom_field_values.defId"),
  ...to("assistant_memories")("assistant_memory_links.memoryId"),
  ...to("webhooks")("webhook_deliveries.webhookId"),
  ...to("readiness_records")("task_gates.recordId"),
  ...to("wf_apps")(
    "wf_items.appId",
    "wf_sla_policies.appId",
    "wf_states.appId",
    "wf_transitions.appId"
  ),
  ...to("wf_states")(
    "wf_events.fromStateId",
    "wf_events.toStateId",
    "wf_items.stateId",
    "wf_sla_policies.stateId",
    "wf_sla_policies.toStateId",
    "wf_transitions.fromStateId",
    "wf_transitions.toStateId"
  ),
  ...to("wf_items")(
    "drawing_sheets.holdRfiId",
    "time_entries.wfItemId",
    "wf_events.itemId"
  ),
  ...to("deliveries")("wf_items.linkedDeliveryId"),
  ...to("agent_items")("agent_events.itemId"),

  // Columns whose target depends on a type column in the same row.
  {
    table: "role_assignments",
    column: "scopeId",
    parent: "workspaces",
    when: { column: "scopeType", equals: "workspace" },
  },
  {
    table: "role_assignments",
    column: "scopeId",
    parent: "projects",
    when: { column: "scopeType", equals: "project" },
  },
  {
    table: "readiness_records",
    column: "linkId",
    parent: "wf_items",
    when: { column: "linkType", equals: "log" },
  },
  {
    table: "readiness_records",
    column: "linkId",
    parent: "deliveries",
    when: { column: "linkType", equals: "delivery" },
  },
  {
    table: "readiness_records",
    column: "linkId",
    parent: "drawing_sheets",
    when: { column: "linkType", equals: "sheet" },
  },
  {
    table: "time_entries",
    column: "sourceId",
    parent: "daily_reports",
    when: { column: "source", equals: "daily_report" },
  },
];

/**
 * Id-style columns deliberately left out, with the reason. Kept here so a new column has to be put
 * on one list or the other (relations.test.ts fails otherwise).
 */
export const NOT_CHECKED: Record<string, string> = {
  "calendar_events.sourceId":
    "target table depends on sourceType (a delivery or a milestone task)",
  "oauth_connections.externalCalendarId":
    "a calendar at the outside service, not a row here",
  "calendar_events.externalId":
    "an id in the person's outside calendar, not a row here",
  "time_entry_history.entryId":
    "kept after the row it names is removed (audit record with names copied in)",
  "time_entry_history.actorId":
    "kept after the row it names is removed (audit record with names copied in)",
  "time_entry_history.workerId":
    "kept after the row it names is removed (audit record with names copied in)",
  "time_entry_history.projectId":
    "kept after the row it names is removed (audit record with names copied in)",
  "time_entry_history.timeCodeId":
    "kept after the row it names is removed (audit record with names copied in)",
  "time_entry_history.batchId": "groups the rows of one save, not a row",
  "activities.entityId": "target table depends on entityType (open-ended)",
  "comments.entityId": "target table depends on entityType (open-ended)",
  "custom_field_values.entityId":
    "target table depends on entityType (open-ended)",
  "documents.entityId": "target table depends on entityType (open-ended)",
  "followers.entityId": "target table depends on entityType (open-ended)",
  "assistant_memory_links.targetId":
    "text reference whose meaning depends on relation",
  "daily_report_postings.requestId": "caller's request id, not a row",
  "model_workspace_receipts.requestId": "caller's request id, not a row",
  "production_events.requestId": "caller's request id, not a row",
  "offline_operation_receipts.operationId": "device's operation id, not a row",
  "webhook_deliveries.deliveryId": "delivery attempt id, not a row",
  "procore_links.procoreCompanyId": "company id in Procore, not a row",
  "procore_links.procoreProjectId": "project id in Procore, not a row",
  "procore_records.externalId": "record id in Procore, not a row",
  "users.openId": "sign-in provider's subject, not a row",
  "tenant_invitations.claimedOpenId": "sign-in provider's subject, not a row",
  "tenant_membership_audit.openId": "sign-in provider's subject, not a row",
  "tenant_membership_audit.tenantId": "company id in the registry, not a row",
};
