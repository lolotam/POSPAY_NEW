-- 1. The branch of the document an attachment belongs to.
ALTER TABLE files ADD COLUMN branch_id uuid;
ALTER TABLE files ADD CONSTRAINT files_tenant_branch_fk
  FOREIGN KEY (tenant_id, branch_id) REFERENCES branches(tenant_id, id);
CREATE INDEX IF NOT EXISTS idx_files_tenant_branch ON files(tenant_id, branch_id);
CREATE INDEX IF NOT EXISTS idx_files_tenant_attached
  ON files(tenant_id, attached_to_type, attached_to_id);

-- 2. Backfill for the parents that are deterministic in SQL.
UPDATE files f SET branch_id = p.branch_id
  FROM purchases p
 WHERE f.attached_to_type = 'purchase' AND f.attached_to_id = p.id AND f.tenant_id = p.tenant_id
   AND f.branch_id IS NULL;
UPDATE files f SET branch_id = p.branch_id
  FROM purchase_orders p
 WHERE f.attached_to_type = 'purchase-order' AND f.attached_to_id = p.id AND f.tenant_id = p.tenant_id
   AND f.branch_id IS NULL;
UPDATE files f SET branch_id = w.branch_id
  FROM work_orders w
 WHERE f.attached_to_type = 'work_order' AND f.attached_to_id = w.id AND f.tenant_id = w.tenant_id
   AND f.branch_id IS NULL;
UPDATE files f SET branch_id = w.branch_id
  FROM vehicle_inspections i JOIN work_orders w ON w.id = i.work_order_id AND w.tenant_id = i.tenant_id
 WHERE f.attached_to_type = 'inspection' AND f.attached_to_id = i.id AND f.tenant_id = i.tenant_id
   AND f.branch_id IS NULL;
UPDATE files f SET branch_id = wh.branch_id
  FROM insurance_estimates e JOIN warehouses wh ON wh.id = e.warehouse_id AND wh.tenant_id = e.tenant_id
 WHERE f.attached_to_type = 'estimate' AND f.attached_to_id = e.id AND f.tenant_id = e.tenant_id
   AND f.branch_id IS NULL;

-- 3. The flag the serving route and the storage script agree on.
UPDATE files SET is_private = true
 WHERE attached_to_type IN ('purchase', 'purchase-order', 'work_order', 'inspection', 'estimate')
   AND is_private = false;

-- 4. The private copy of the object, written by the copy script (review round 2,
--    finding 2). `file_url` keeps the ORIGINAL url for the grace period, so a
--    rollback answers the url the client rendered before the station; the
--    private object is read from this column and survives the purge.
ALTER TABLE files ADD COLUMN private_file_url text;

-- 5. The source of a linked row (review round 2, finding 3; review round 3,
--    finding 2). A linked row keeps the branch stamp of its source and is never
--    re-stamped when the stock location of the estimate it was linked to moves
--    to another branch.
--    The mark carries NO foreign key on purpose: `ON DELETE SET NULL` erased
--    it when the source was deleted, and the linked row then followed the
--    branch of the estimate, so the people of the branch the estimate arrived
--    in could read the content of the branch the source stayed in. The scope
--    of the source is written on the linked row itself and outlives the source.
ALTER TABLE files ADD COLUMN linked_from_file_id uuid;
ALTER TABLE files ADD COLUMN link_source_branch_id uuid;
CREATE INDEX IF NOT EXISTS idx_files_linked_from ON files(tenant_id, linked_from_file_id);
CREATE INDEX IF NOT EXISTS idx_files_link_source_branch ON files(tenant_id, link_source_branch_id);

-- 6. The private copy of a photo written before the unified `files` table
--    (review round 2, finding 6): such a photo has no row of its own, so the
--    copy script needs a column of its own to record the private object.
ALTER TABLE inspection_photos ADD COLUMN private_photo_url text;

-- 7. The moment the copy script verified the private copy (review round 3,
--    finding 4). The copy log is rebuilt from the state of the database when
--    an entry is lost, and a photo written before the unified `files` table
--    has no `updated_at` of its own: its `created_at` was read as the moment
--    of the copy, so a photo older than the grace period became eligible for
--    the purge right after the rebuild. The script that verifies a copy writes
--    the date here, and a row without a date is never old enough to be purged.
ALTER TABLE files ADD COLUMN private_copied_at timestamp;
ALTER TABLE inspection_photos ADD COLUMN private_copied_at timestamp;
