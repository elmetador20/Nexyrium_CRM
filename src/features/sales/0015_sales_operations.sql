CREATE TABLE IF NOT EXISTS sales_activation (
  singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
  activated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO sales_activation(singleton) VALUES(true) ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS sales_supervisors (
  manager_id uuid PRIMARY KEY REFERENCES users(id),
  head_id uuid NOT NULL REFERENCES users(id), CHECK(head_id<>manager_id)
);
CREATE TABLE IF NOT EXISTS sales_scope_initialized (user_id uuid PRIMARY KEY REFERENCES users(id));
WITH leaders AS (
 SELECT DISTINCT u.id FROM users u JOIN user_roles ur ON ur.user_id=u.id JOIN roles r ON r.id=ur.role_id
 WHERE u.is_active AND r.slug IN ('sales_head','sales_manager')
), initialized AS (
 INSERT INTO sales_scope_initialized SELECT id FROM leaders ON CONFLICT DO NOTHING RETURNING user_id
)
INSERT INTO user_departments(user_id,department_id)
SELECT i.user_id,d.id FROM initialized i CROSS JOIN departments d WHERE lower(d.slug) IN ('design','technology')
ON CONFLICT DO NOTHING;
WITH people AS (
 SELECT u.id,r.slug FROM users u JOIN user_roles ur ON ur.user_id=u.id JOIN roles r ON r.id=ur.role_id WHERE u.is_active
)
INSERT INTO sales_supervisors(manager_id,head_id)
SELECT m.id,h.id FROM people m CROSS JOIN people h WHERE m.slug='sales_manager' AND h.slug='sales_head'
AND m.id<>h.id AND (SELECT count(*) FROM people WHERE slug='sales_head')=1
ON CONFLICT DO NOTHING;
WITH people AS (
 SELECT u.id,r.slug FROM users u JOIN user_roles ur ON ur.user_id=u.id JOIN roles r ON r.id=ur.role_id WHERE u.is_active
)
INSERT INTO sales_memberships(rep_id,manager_id)
SELECT r.id,m.id FROM people r CROSS JOIN people m WHERE r.slug IN ('sales_rep','sales') AND m.slug='sales_manager'
AND r.id<>m.id AND (SELECT count(*) FROM people WHERE slug='sales_manager')=1 ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS sales_routing (
 department_id uuid NOT NULL REFERENCES departments(id),rep_id uuid NOT NULL REFERENCES sales_memberships(rep_id),
 weight integer NOT NULL DEFAULT 1 CHECK(weight BETWEEN 0 AND 10), score integer NOT NULL DEFAULT 0,
 PRIMARY KEY(department_id,rep_id)
);
INSERT INTO sales_routing(department_id,rep_id,weight)
SELECT d.id,m.rep_id,0 FROM sales_memberships m CROSS JOIN departments d WHERE lower(d.slug) IN ('design','technology')
AND EXISTS(SELECT 1 FROM user_departments md WHERE md.user_id=m.manager_id AND md.department_id=d.id)
AND (NOT EXISTS(SELECT 1 FROM user_departments rd WHERE rd.user_id=m.rep_id)
 OR EXISTS(SELECT 1 FROM user_departments rd WHERE rd.user_id=m.rep_id AND rd.department_id=d.id))
ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS sales_auto_assignments (
 lead_id uuid PRIMARY KEY REFERENCES leads(id) DEFERRABLE INITIALLY DEFERRED,
 rep_id uuid NOT NULL REFERENCES users(id),department_id uuid NOT NULL REFERENCES departments(id),
 assigned_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE sales_routing ADD COLUMN IF NOT EXISTS daily_limit integer CHECK(daily_limit>=0),
 ADD COLUMN IF NOT EXISTS open_limit integer CHECK(open_limit>=0),
 ADD COLUMN IF NOT EXISTS untouched_limit integer CHECK(untouched_limit>=0);
CREATE INDEX IF NOT EXISTS sales_auto_day_idx ON sales_auto_assignments(department_id,rep_id,assigned_at);
CREATE OR REPLACE FUNCTION sales_route_new_lead() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE chosen uuid; total integer;
BEGIN
 IF NEW.owner_id IS NOT NULL OR NEW.department_id IS NULL THEN RETURN NEW; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(NEW.department_id::text,25));
 WITH eligible AS (
 UPDATE sales_routing s SET score=s.score+s.weight
 FROM users u,sales_memberships m,user_departments md
 WHERE s.department_id=NEW.department_id AND s.weight>0 AND u.id=s.rep_id AND u.is_active
 AND NOT EXISTS(SELECT 1 FROM people_profiles p WHERE p.user_id=u.id AND p.employment_status IN ('terminated','on_leave'))
 AND (NOT EXISTS(SELECT 1 FROM user_departments rd WHERE rd.user_id=u.id)
      OR EXISTS(SELECT 1 FROM user_departments rd WHERE rd.user_id=u.id AND rd.department_id=s.department_id))
 AND (s.daily_limit IS NULL OR (SELECT count(*) FROM sales_auto_assignments h
      WHERE h.department_id=s.department_id AND h.rep_id=s.rep_id AND h.assigned_at >=
      (date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata')) < s.daily_limit)
 AND (s.open_limit IS NULL OR (SELECT count(*) FROM leads l WHERE l.department_id=s.department_id
      AND l.owner_id=s.rep_id AND l.archived_at IS NULL AND l.status NOT IN ('won','lost')) < s.open_limit)
 AND (s.untouched_limit IS NULL OR (SELECT count(*) FROM leads l WHERE l.department_id=s.department_id
      AND l.owner_id=s.rep_id AND l.archived_at IS NULL AND l.status='new') < s.untouched_limit)
 AND m.rep_id=u.id AND md.user_id=m.manager_id AND md.department_id=s.department_id
 AND EXISTS(SELECT 1 FROM user_roles ur JOIN roles r ON r.id=ur.role_id WHERE ur.user_id=u.id AND r.slug in ('sales','sales_rep'))
 RETURNING s.rep_id,s.score,s.weight
 ) SELECT rep_id,sum(weight) OVER () INTO chosen,total FROM eligible ORDER BY score DESC,rep_id LIMIT 1;
 IF chosen IS NOT NULL THEN
 UPDATE sales_routing SET score=score-total WHERE department_id=NEW.department_id AND rep_id=chosen;
 NEW.owner_id:=chosen;
 INSERT INTO sales_auto_assignments(lead_id,rep_id,department_id) VALUES(NEW.id,chosen,NEW.department_id);
 END IF;
 RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER sales_route_new_lead BEFORE INSERT ON leads FOR EACH ROW EXECUTE FUNCTION sales_route_new_lead();
CREATE TABLE IF NOT EXISTS sales_monthly_goals (
 department_id uuid NOT NULL REFERENCES departments(id),rep_id uuid NOT NULL REFERENCES users(id),
 month_start date NOT NULL CHECK(extract(day from month_start)=1),
 metric text NOT NULL CHECK(metric IN ('won_inr','won_count')),
 goal numeric(16,2) NOT NULL CHECK(goal>0 AND (metric<>'won_count' OR goal=trunc(goal))),
 updated_by uuid NOT NULL REFERENCES users(id), PRIMARY KEY(department_id,rep_id,month_start,metric)
);
CREATE TABLE IF NOT EXISTS sales_converted_clients (
 client_id uuid PRIMARY KEY REFERENCES clients(id), lead_id uuid NOT NULL REFERENCES leads(id), department_id uuid NOT NULL REFERENCES departments(id)
);
CREATE OR REPLACE FUNCTION sales_register_conversion() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF OLD.converted_at IS NULL AND NEW.converted_at IS NOT NULL AND NEW.department_id IS NOT NULL THEN
 INSERT INTO sales_converted_clients(client_id,lead_id,department_id)
 SELECT c.id,NEW.id,NEW.department_id FROM client_leads cl JOIN clients c ON c.id=cl.client_id
 WHERE cl.lead_id=NEW.id AND c.created_at=transaction_timestamp() AND c.created_at>= (SELECT activated_at FROM sales_activation WHERE singleton)
 AND EXISTS(SELECT 1 FROM deals d WHERE d.client_id=c.id AND d.lead_id=NEW.id)
 ON CONFLICT DO NOTHING;
 END IF; RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER sales_register_conversion AFTER UPDATE OF converted_at ON leads FOR EACH ROW EXECUTE FUNCTION sales_register_conversion();

CREATE TABLE IF NOT EXISTS sales_collection_targets (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 department_id uuid NOT NULL REFERENCES departments(id), rep_id uuid REFERENCES users(id),
 month_start date NOT NULL CHECK(extract(day from month_start)=1),
 target_inr numeric(16,2) NOT NULL CHECK(target_inr>0), updated_by uuid NOT NULL REFERENCES users(id)
);
CREATE UNIQUE INDEX IF NOT EXISTS sales_collection_department_goal ON sales_collection_targets(department_id,month_start) WHERE rep_id IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS sales_collection_rep_goal ON sales_collection_targets(department_id,month_start,rep_id) WHERE rep_id IS NOT NULL;

CREATE OR REPLACE FUNCTION sales_notify_owner() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE event_type text := 'lead.assigned';
BEGIN
 IF NEW.owner_id IS NULL THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' THEN
   IF OLD.owner_id IS NOT DISTINCT FROM NEW.owner_id THEN RETURN NEW; END IF;
   IF OLD.owner_id IS NOT NULL THEN event_type:='lead.reassigned'; END IF;
 END IF;
 INSERT INTO notifications(recipient_user_id,type,title,body,resource_type,resource_id,dedupe_key,metadata)
 SELECT u.id,event_type,'Lead assigned to you','Open the lead to review the next step.','lead',NEW.id,
   concat_ws(':',event_type,NEW.id,u.id,txid_current()),'{}'::jsonb FROM users u WHERE u.id=NEW.owner_id AND u.is_active
 AND EXISTS(SELECT 1 FROM sales_memberships m WHERE m.rep_id=u.id)
 AND NOT EXISTS(SELECT 1 FROM people_profiles p WHERE p.user_id=u.id AND p.employment_status='terminated')
 ON CONFLICT(dedupe_key) DO NOTHING;
 RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER sales_notify_owner AFTER INSERT OR UPDATE OF owner_id ON leads
FOR EACH ROW EXECUTE FUNCTION sales_notify_owner();

CREATE OR REPLACE FUNCTION sales_notify_goal() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.rep_id IS NOT NULL THEN
 INSERT INTO notifications(recipient_user_id,type,title,body,resource_type,dedupe_key,metadata)
 SELECT u.id,'sales.target','Sales target updated','Your monthly sales target has changed.','sales_target',
 concat_ws(':','sales.target',TG_TABLE_NAME,NEW.department_id,NEW.rep_id,NEW.month_start,txid_current()),'{}'::jsonb
 FROM users u WHERE u.id=NEW.rep_id AND u.is_active ON CONFLICT(dedupe_key) DO NOTHING;
 END IF;
 RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER sales_notify_goal AFTER INSERT OR UPDATE ON sales_monthly_goals FOR EACH ROW EXECUTE FUNCTION sales_notify_goal();
CREATE OR REPLACE TRIGGER sales_notify_collection_goal AFTER INSERT OR UPDATE ON sales_collection_targets FOR EACH ROW EXECUTE FUNCTION sales_notify_goal();

CREATE OR REPLACE FUNCTION sales_notify_win() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO notifications(recipient_user_id,type,title,body,resource_type,dedupe_key,metadata)
 SELECT u.id,'sales.win','Deal closed','A salesperson on your team closed a deal.','sales_overview',
 concat_ws(':','sales.win',NEW.deal_id,u.id),'{}'::jsonb FROM users u
 JOIN deals d ON d.id=NEW.deal_id
 WHERE u.is_active AND (u.id=NEW.manager_id OR EXISTS(SELECT 1 FROM sales_supervisors s WHERE s.head_id=u.id AND s.manager_id=NEW.manager_id))
 AND EXISTS(SELECT 1 FROM user_departments ud WHERE ud.user_id=u.id AND ud.department_id=d.department_id)
 AND EXISTS(SELECT 1 FROM user_roles ur JOIN roles r ON r.id=ur.role_id WHERE ur.user_id=u.id AND r.slug IN ('sales_head','sales_manager'))
 ON CONFLICT(dedupe_key) DO NOTHING;
 RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER sales_notify_win AFTER INSERT ON sales_closings FOR EACH ROW EXECUTE FUNCTION sales_notify_win();
