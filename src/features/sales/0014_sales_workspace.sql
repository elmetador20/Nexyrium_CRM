-- Review-only migration candidate. Register in the project migration journal before release.
CREATE TABLE sales_memberships (
  rep_id uuid PRIMARY KEY REFERENCES users(id),
  manager_id uuid NOT NULL REFERENCES users(id),
  CHECK (rep_id <> manager_id)
);
CREATE TABLE sales_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  department_id uuid NOT NULL REFERENCES departments(id),
  starts_on date NOT NULL,
  currency varchar(3) NOT NULL,
  minimum_value numeric(14,2) NOT NULL CHECK (minimum_value >= 0),
  rate_bps integer NOT NULL CHECK (rate_bps BETWEEN 0 AND 10000),
  approved_by uuid NOT NULL REFERENCES users(id),
  UNIQUE (department_id, currency, starts_on, minimum_value)
);
CREATE TABLE sales_closings (
  deal_id uuid PRIMARY KEY REFERENCES deals(id),
  rep_id uuid NOT NULL REFERENCES users(id),
  manager_id uuid NOT NULL REFERENCES users(id),
  plan_id uuid REFERENCES sales_plans(id),
  won_value numeric(14,2) NOT NULL,
  currency varchar(3) NOT NULL,
  closed_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sales_closings_rep_currency ON sales_closings(rep_id,currency);
CREATE FUNCTION capture_sales_closing() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.stage = 'won' THEN
    INSERT INTO sales_closings(deal_id,rep_id,manager_id,plan_id,won_value,currency)
    SELECT NEW.id, m.rep_id, m.manager_id, (
      SELECT id FROM sales_plans p WHERE p.department_id=NEW.department_id
      AND p.currency=NEW.currency AND p.minimum_value<=NEW.expected_value
      AND p.starts_on=(SELECT max(v.starts_on) FROM sales_plans v WHERE
        v.department_id=NEW.department_id AND v.currency=NEW.currency
        AND v.starts_on<=(now() AT TIME ZONE 'Asia/Kolkata')::date)
      ORDER BY p.minimum_value DESC LIMIT 1
    ), NEW.expected_value, NEW.currency FROM sales_memberships m WHERE m.rep_id=NEW.owner_id
    ON CONFLICT (deal_id) DO NOTHING;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER sales_capture_win AFTER INSERT OR UPDATE OF stage ON deals
FOR EACH ROW EXECUTE FUNCTION capture_sales_closing();
CREATE TABLE sales_payouts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  rep_id uuid NOT NULL REFERENCES users(id),
  currency varchar(3) NOT NULL,
  amount_minor numeric(20,0) NOT NULL CHECK (amount_minor>0),
  reference varchar(120) NOT NULL,
  paid_by uuid NOT NULL REFERENCES users(id),
  paid_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (rep_id,currency,reference)
);
CREATE VIEW sales_closing_totals AS
SELECT c.*, p.rate_bps,
  coalesce(x.collected,0) AS collected_minor,
  round(coalesce(x.collected,0)*p.rate_bps/10000) AS earned_minor
FROM sales_closings c LEFT JOIN sales_plans p ON p.id=c.plan_id
LEFT JOIN LATERAL (
  SELECT sum(a.allocated_amount_minor) AS collected FROM invoices i
  JOIN payment_allocations a ON a.invoice_id=i.id JOIN payments pay ON pay.id=a.payment_id
  WHERE i.deal_id=c.deal_id AND pay.status='posted' AND pay.currency_code=c.currency
  AND i.currency_code=c.currency
) x ON true;
INSERT INTO roles(name,slug) VALUES ('Sales Head','sales_head'),('Sales Manager','sales_manager'),('Sales Representative','sales_rep');
INSERT INTO role_permissions(role_id,permission_id)
SELECT r.id,p.id FROM roles r CROSS JOIN permissions p WHERE
(r.slug IN ('sales_head','sales_manager','sales_rep') AND p.slug IN ('crm:read','crm:leads:read','crm:leads:update'))
OR (r.slug IN ('sales_head','sales_manager') AND p.slug IN ('crm:leads:create','crm:leads:convert','crm:deals:read','crm:deals:create','crm:deals:update','crm:clients:read'));
CREATE TABLE sales_assignment_history (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 lead_id uuid NOT NULL REFERENCES leads(id),
 rep_id uuid NOT NULL REFERENCES users(id),
 assigned_by uuid NOT NULL REFERENCES users(id),
 assigned_at timestamptz NOT NULL DEFAULT now()
);
