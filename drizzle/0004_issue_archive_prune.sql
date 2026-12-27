ALTER TABLE issues ADD COLUMN archived_at INTEGER;
--> statement-breakpoint
ALTER TABLE issues ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0;
