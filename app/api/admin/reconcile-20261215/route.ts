import { NextResponse } from "next/server";
import pg from "pg";

export const runtime = "nodejs";

function authorized(request: Request) {
  const expected = process.env.BUDGY_RECONCILE_TOKEN;
  const url = new URL(request.url);
  const received = request.headers.get("x-budgy-reconcile-token") || url.searchParams.get("k");
  return Boolean(expected && received && received === expected);
}

async function inspect(request: Request) {
  if (!authorized(request)) return NextResponse.json({ ok: false }, { status: 401 });
  const connectionString = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;
  if (!connectionString) return NextResponse.json({ ok: false, error: "database_unconfigured" }, { status: 503 });
  const client = new pg.Client({ connectionString });
  await client.connect();
  try {
    const profile = await client.query("select user_id as id, username from profiles where lower(username)=lower('Jnor7')");
    if (profile.rowCount !== 1) return NextResponse.json({ ok: false, error: "profile_not_found" }, { status: 409 });
    const userId = profile.rows[0].id;
    const q = async (sql: string, params: unknown[] = []) => (await client.query(sql, params)).rows;
    const result = {
      accounts: await q("select id,name,account_type,balance,snapshot_date,include_in_cash,note from finance_accounts where user_id=$1 order by name", [userId]),
      budget: await q("select id,title,amount,potential_amount,type,category,bucket,scope,date,status,account_name,payment_status,affects_projection,is_archived,is_exceptional,exclude_from_average,context,business_project,counts_as_earned_income,recurring_key,rollover_status from budget_entries where user_id=$1 and date between '2026-09-01' and '2027-01-31' order by date,title", [userId]),
      subscriptions: await q("select id,title,amount,due_day,category,scope,is_active,note,currency,lifecycle_status,next_expected_payment,payment_account from subscriptions where user_id=$1 order by title", [userId]),
      tenants: await q("select * from tenants where user_id=$1 order by name", [userId]),
      rentPayments: await q("select * from rent_payments where user_id=$1 and year=2026 and month between 9 and 12 order by year,month,id", [userId]),
      tenantDebts: await q("select * from tenant_debts where user_id=$1 order by year,month,label", [userId]),
      businesses: await q("select * from businesses where user_id=$1 order by name", [userId]),
      businessTransactions: await q("select id,business_id,title,type,amount,category,date,note,transaction_kind,original_amount,original_currency,converted_amount,reporting_currency,payment_status,amount_paid,status from business_transactions where user_id=$1 and date between '2026-09-01' and '2026-12-31' order by date,title", [userId]),
      businessPayments: await q("select id,business_id,transaction_id,amount_original,currency,exchange_rate,amount_reporting,reporting_currency,date,method,note from business_payments where user_id=$1 order by date,id", [userId]),
      businessContacts: await q("select id,business_id,name,type,email,phone,note from business_contacts where user_id=$1 order by name", [userId]),
      financeProjects: await q("select * from finance_projects where user_id=$1 order by name", [userId]),
      financeDebts: await q("select * from finance_debts where user_id=$1 order by name", [userId]),
      provisions: await q("select * from finance_provisions where user_id=$1 order by target_date,name", [userId]),
    };
    const mode = new URL(request.url).searchParams.get("view");
    if (mode === "focus") {
      return NextResponse.json({ ok: true, result: {
        accounts: result.accounts,
        budget: result.budget.filter((x: any) => new Date(x.date) >= new Date("2026-11-01")),
        subscriptions: result.subscriptions,
        tenants: result.tenants,
        rentPayments: result.rentPayments,
        tenantDebts: result.tenantDebts,
        businesses: result.businesses,
        businessTransactions: result.businessTransactions,
        businessPayments: result.businessPayments,
        businessContacts: result.businessContacts,
        financeProjects: result.financeProjects,
        financeDebts: result.financeDebts,
        provisions: result.provisions
      }});
    }
    return NextResponse.json({ ok: true, result });
  } catch (error) {
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : "unknown" }, { status: 500 });
  } finally {
    await client.end();
  }
}

export async function GET(request: Request) { return inspect(request); }
export async function POST(request: Request) { return inspect(request); }
