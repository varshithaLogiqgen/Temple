BEGIN;
CREATE TABLE temples (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 slug varchar(64) UNIQUE NOT NULL CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
 name varchar(150) NOT NULL CHECK (length(trim(name))>0),
 published boolean NOT NULL DEFAULT false
);
ALTER TABLE temples ENABLE ROW LEVEL SECURITY;
CREATE POLICY visible ON temples FOR SELECT TO temple_api USING (published);
GRANT SELECT ON temples TO temple_api;
INSERT INTO temples(slug,name,published) VALUES ('sri-venkateshwara','Sri Venkateshwara Temple',true);
COMMIT;
