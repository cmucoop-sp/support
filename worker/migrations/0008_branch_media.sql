-- Separate Sound, TV, Banner, and Music data by branch ('center' default for existing data, 's1' for S1 branch)
ALTER TABLE banners ADD COLUMN branch TEXT NOT NULL DEFAULT 'center';
CREATE INDEX IF NOT EXISTS banners_branch ON banners(branch, pos);

ALTER TABLE sounds ADD COLUMN branch TEXT NOT NULL DEFAULT 'center';
CREATE INDEX IF NOT EXISTS sounds_branch ON sounds(branch, rid);

ALTER TABLE music_queue ADD COLUMN branch TEXT NOT NULL DEFAULT 'center';
CREATE INDEX IF NOT EXISTS mq_branch_status ON music_queue(branch, status, seq);
