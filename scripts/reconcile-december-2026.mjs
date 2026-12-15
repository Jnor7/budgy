import pg from "pg";

const connectionString = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;
if (!connectionString) throw new Error("Budgy reconciliation: database URL missing");
const client = new pg.Client({ connectionString });
await client.connect();

async function budget(userId,item){
  const found=await client.query(`select id from budget_entries where user_id=$1 and lower(trim(title))=lower(trim($2)) and date_trunc('month',date)=date_trunc('month',$3::date) and not is_archived order by id limit 1`,[userId,item.title,item.date]);
  const status=["paid","received"].includes(item.payment)?"recu":"non";
  const values=[item.title,item.amount,item.type,item.category,item.bucket,item.scope,item.date,item.note??"",item.amount,status,item.account??"LCL",item.payment,item.affects??item.payment==="planned",item.exceptional??false,item.excludeAverage??false,item.context??null,item.businessProject??null,item.ownerAdvance??false,item.earned??true,item.recurringKey??null];
  if(found.rows[0]) await client.query(`update budget_entries set title=$2,amount=$3,type=$4,category=$5,bucket=$6,scope=$7,date=$8,note=$9,potential_amount=$10,status=$11,account_name=$12,payment_status=$13,affects_projection=$14,is_exceptional=$15,exclude_from_average=$16,context=$17,business_project=$18,owner_advance=$19,counts_as_earned_income=$20,recurring_key=$21,is_archived=false where id=$1`,[found.rows[0].id,...values]);
  else await client.query(`insert into budget_entries(user_id,title,amount,type,category,bucket,scope,date,note,potential_amount,status,account_name,payment_status,affects_projection,is_exceptional,exclude_from_average,context,business_project,owner_advance,counts_as_earned_income,recurring_key) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21)`,[userId,...values]);
}
async function sub(userId,o){
  const aliases=o.aliases.map(x=>x.toLowerCase().trim());
  const rows=(await client.query(`select id from subscriptions where user_id=$1 and lower(trim(title))=any($2::text[]) order by id`,[userId,aliases])).rows;
  let keep=rows[0]?.id;
  if(!keep){
    keep=(await client.query(`insert into subscriptions(user_id,title,amount,due_day,category,system_image,color_hex,scope,is_active,note,currency,frequency,payment_account,lifecycle_status,last_payment,next_expected_payment,cancel_requested) values($1,$2,$3,$4,'Abonnement','creditcard.fill','#7B61FF',$5,true,$6,$7,'MONTHLY',$8,$9,$10,$11,false) returning id`,[userId,o.title,o.amount,o.dueDay,o.scope,o.note??"Réconcilié le 15/12/2026",o.currency??"EUR",o.account,o.lifecycle??"ACTIVE",o.last??null,o.next??null])).rows[0].id;
  } else {
    await client.query(`update subscriptions set title=$2,amount=$3,due_day=$4,category='Abonnement',scope=$5,is_active=$6,note=$7,currency=$8,frequency='MONTHLY',payment_account=$9,lifecycle_status=$10,last_payment=$11,next_expected_payment=$12 where id=$1`,[keep,o.title,o.amount,o.dueDay,o.scope,(o.lifecycle??"ACTIVE")!=="CANCELLED",o.note??"Réconcilié le 15/12/2026",o.currency??"EUR",o.account,o.lifecycle??"ACTIVE",o.last??null,o.next??null]);
  }
  for(const row of rows) if(row.id!==keep) await client.query(`update subscriptions set is_active=false,lifecycle_status='CANCELLED',note=concat_ws(' · ',nullif(note,''),'Doublon archivé lors de la réconciliation du 15/12/2026') where id=$1`,[row.id]);
}
async function addTx(userId,businessId,{title,amount,type,date,category,kind,note}){
  const found=await client.query(`select id from business_transactions where user_id=$1 and business_id=$2 and lower(title)=lower($3) and date=$4::date and status='active' limit 1`,[userId,businessId,title,date]);
  if(found.rows[0]) return found.rows[0].id;
  const id=(await client.query(`insert into business_transactions(user_id,business_id,title,type,amount,category,date,note,transaction_kind,original_amount,original_currency,exchange_rate,converted_amount,reporting_currency,exchange_rate_date,discount,payment_status,amount_paid,status) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$5,'EUR',1,$5,'EUR',$7,0,'paid',$5,'active') returning id`,[userId,businessId,title,type,amount,category,date,note,kind])).rows[0].id;
  await client.query(`insert into business_transaction_lines(user_id,business_id,transaction_id,description,quantity,unit_price_original,original_currency,exchange_rate,unit_price_reporting,unit_cost_reporting,line_total_reporting,stock_effect) values($1,$2,$3,$4,1,$5,'EUR',1,$5,0,$5,0)`,[userId,businessId,id,title,amount]);
  await client.query(`insert into business_payments(user_id,business_id,transaction_id,amount_original,currency,exchange_rate,amount_reporting,reporting_currency,date,method,note) values($1,$2,$3,$4,'EUR',1,$4,'EUR',$5,'Virement',$6)`,[userId,businessId,id,amount,date,note]);
  return id;
}

try{
  await client.query("begin");
  const p=await client.query("select user_id as id from profiles where lower(username)=lower('Jnor7')");
  if(p.rowCount!==1) throw new Error("Budgy reconciliation: profile missing");
  const userId=p.rows[0].id;

  await client.query(`update finance_accounts set name='LCL courant',balance=4866,snapshot_date='2026-12-15',note='Solde actuel confirmé le 15/12/2026',updated_at=now() where user_id=$1 and name='LCL' and not exists(select 1 from finance_accounts where user_id=$1 and name='LCL courant')`,[userId]);
  for(const a of [
    ["LCL courant","BANK",4866,true,"Solde actuel confirmé le 15/12/2026"],
    ["LCL LDDS","BANK",121,true,"Épargne LDDS confirmée le 15/12/2026"],
    ["Revolut","BANK",32.11,true,"Solde application confirmé le 15/12/2026"],
    ["Banque Postale courant","BANK",9.79,true,"Solde application confirmé le 15/12/2026"],
    ["Banque Postale épargne","BANK",258.17,true,"Épargne confirmée le 15/12/2026"],
  ]) await client.query(`insert into finance_accounts(user_id,name,account_type,balance,snapshot_date,include_in_cash,note) values($1,$2,$3,$4,'2026-12-15',$5,$6) on conflict(user_id,name) do update set account_type=excluded.account_type,balance=excluded.balance,snapshot_date=excluded.snapshot_date,include_in_cash=excluded.include_in_cash,note=excluded.note,updated_at=now()`,[userId,...a]);

  await client.query(`update budget_entries set is_archived=true,payment_status='cancelled',affects_projection=false,note=concat_ws(' · ',nullif(note,''),'Archivé le 15/12/2026 : échéance terminée ou ancienne prévision') where user_id=$1 and date>='2026-12-01' and not is_archived and (lower(trim(title)) in ('prêt flexible lcl','dernier remboursement lcl','loyer jr') or lower(title) like 'zhongda —%')`,[userId]);
  await client.query(`update budget_entries set is_archived=true,payment_status='cancelled',affects_projection=false where user_id=$1 and date between '2026-12-01' and '2026-12-31' and not is_archived and (lower(title) like 'destin %' or lower(title) like 'arriéré destin%')`,[userId]);

  for(const x of [
    {title:"Paye de l'alternance",amount:2131.60,type:"revenu",category:"Salaire",bucket:"Rentrées",scope:"Personnel",date:"2026-12-01",note:"Salaire novembre versé le 27/11, affecté au budget de décembre.",account:"LCL courant",payment:"received"},
    {title:"CAF",amount:452.01,type:"revenu",category:"Aides",bucket:"Rentrées",scope:"Personnel",date:"2026-12-04",account:"LCL courant",payment:"received",recurringKey:"caf"},
    {title:"Tontine maman",amount:450,type:"depense",category:"Tontine",bucket:"Charges fixes",scope:"Personnel",date:"2026-12-04",note:"Versement Olga / tontine liée à maman.",account:"Revolut",payment:"paid",recurringKey:"tontine-maman"},
    {title:"Internet",amount:38.91,type:"depense",category:"Abonnements",bucket:"Abonnements",scope:"Personnel",date:"2026-12-01",note:"Prélèvement SFR constaté sur LCL.",account:"LCL courant",payment:"paid",recurringKey:"internet"},
    {title:"Téléphone — décembre",amount:98.55,type:"depense",category:"Télécom",bucket:"Charges fixes",scope:"Personnel",date:"2026-12-03",note:"Prélèvement SFR réel de décembre ; la base récurrente reste 16,98 € pour janvier.",account:"LCL courant",payment:"paid",exceptional:true},
    {title:"Metal",amount:18.99,type:"depense",category:"Abonnements",bucket:"Abonnements",scope:"Personnel",date:"2026-12-05",account:"Revolut",payment:"paid",recurringKey:"metal"},
    {title:"Apple Music",amount:5.99,type:"depense",category:"Abonnements",bucket:"Abonnements",scope:"Personnel",date:"2026-12-07",account:"LCL courant",payment:"paid",recurringKey:"apple-music"},
    {title:"ChatGPT",amount:22.40,type:"depense",category:"Abonnements",bucket:"Abonnements",scope:"Personnel",date:"2026-12-07",note:"24 USD, montant EUR réellement débité.",account:"Revolut",payment:"paid",recurringKey:"chatgpt"},
    {title:"Assurance Clio",amount:54.87,type:"depense",category:"Transport",bucket:"Charges fixes",scope:"Personnel",date:"2026-12-07",account:"Revolut",payment:"paid",recurringKey:"assurance-clio"},
    {title:"Polo 5 assurance",amount:55.90,type:"depense",category:"Transport",bucket:"Charges fixes",scope:"Personnel",date:"2026-12-07",account:"Revolut",payment:"paid",recurringKey:"polo-5-assurance"},
    {title:"Meshy AI",amount:22.80,type:"depense",category:"Abonnements",bucket:"Abonnements",scope:"Personnel",date:"2026-12-11",account:"Revolut",payment:"paid"},
    {title:"Destin — paiement décembre",amount:60,type:"revenu",category:"Loyer",bucket:"Rentrées",scope:"Loyers",date:"2026-12-11",note:"Paiement partiel reçu via Jerry, référence DESTIN.",account:"Revolut",payment:"received"},
    {title:"Reste loyer Destin — décembre",amount:290,type:"revenu",category:"Loyer",bucket:"Rentrées",scope:"Loyers",date:"2026-12-31",note:"Reste sur le loyer courant après 60 € encaissés.",account:"Revolut",payment:"planned"},
    {title:"Arriéré Destin — novembre",amount:350,type:"revenu",category:"Loyer",bucket:"Rentrées",scope:"Loyers",date:"2026-12-31",note:"Loyer novembre toujours à régulariser.",account:"Revolut",payment:"planned"},
    {title:"Ancienne dette Destin",amount:100,type:"revenu",category:"Créance",bucket:"Rentrées",scope:"Loyers",date:"2026-12-31",note:"Dette distincte du loyer, pas encore commencée.",account:"Revolut",payment:"planned",earned:false},
    {title:"Avance Théodore",amount:100,type:"depense",category:"Avance / prêt",bucket:"Variable",scope:"Personnel",date:"2026-12-04",note:"Somme prêtée ; contrepartie suivie en créance.",account:"Revolut",payment:"paid",exceptional:true,excludeAverage:true,ownerAdvance:true},
    {title:"À recevoir — Théodore",amount:100,type:"revenu",category:"Créance",bucket:"Rentrées",scope:"Personnel",date:"2026-12-31",note:"Remboursement attendu.",account:"Revolut",payment:"planned",earned:false},
    {title:"Coiffeur — Théodore",amount:15,type:"depense",category:"Coiffure",bucket:"Variable",scope:"Personnel",date:"2026-12-04",account:"Revolut",payment:"paid"},
    {title:"Avance Teddy",amount:50,type:"depense",category:"Avance / prêt",bucket:"Variable",scope:"Personnel",date:"2026-12-14",note:"Somme prêtée ; contrepartie suivie en créance.",account:"Revolut",payment:"paid",exceptional:true,excludeAverage:true,ownerAdvance:true},
    {title:"À recevoir — Teddy",amount:50,type:"revenu",category:"Créance",bucket:"Rentrées",scope:"Personnel",date:"2026-12-31",account:"Revolut",payment:"planned",earned:false},
    {title:"Remboursement Christella — restaurant",amount:25,type:"revenu",category:"Remboursement",bucket:"Rentrées",scope:"Personnel",date:"2026-12-12",account:"Revolut",payment:"received",earned:false},
    {title:"Loyer Mennecy",amount:1368.78,type:"depense",category:"Logement",bucket:"Charges fixes",scope:"Personnel",date:"2026-11-22",note:"Débit réel Essonne Habitat. Montant exceptionnel de novembre ; la base future reste 660 €.",account:"Revolut",payment:"paid",exceptional:true},
    {title:"Alibaba — distributeurs automatiques",amount:2760.24,type:"depense",category:"Investissement business",bucket:"Business",scope:"Business",date:"2026-11-16",note:"Première partie de la commande Alibaba. Deuxième partie prévue en janvier 2027, montant à confirmer.",account:"Revolut",payment:"paid",exceptional:true,excludeAverage:true,context:"BUSINESS_DISTRIBUTEURS",businessProject:"Distributeurs automatiques"},
    {title:"INPI — création GetYourWig",amount:21.74,type:"depense",category:"Frais de création",bucket:"Business",scope:"Business",date:"2026-11-13",account:"Revolut",payment:"paid",exceptional:true,excludeAverage:true,context:"BUSINESS_WIGS",businessProject:"GetYourWig"},
    {title:"IONOS — novembre",amount:1.20,type:"depense",category:"Abonnement business",bucket:"Business",scope:"Business",date:"2026-11-20",account:"Revolut",payment:"paid",businessProject:"GetYourWig"},
    {title:"Qonto — novembre",amount:11.63,type:"depense",category:"Abonnement business",bucket:"Business",scope:"Business",date:"2026-11-29",account:"Revolut",payment:"paid",businessProject:"GetYourWig"},
    {title:"IONOS",amount:1.20,type:"depense",category:"Abonnement business",bucket:"Business",scope:"Business",date:"2026-12-20",account:"Revolut",payment:"planned",businessProject:"GetYourWig",recurringKey:"ionos"},
    {title:"Qonto",amount:11.63,type:"depense",category:"Abonnement business",bucket:"Business",scope:"Business",date:"2026-12-29",account:"Revolut",payment:"planned",businessProject:"GetYourWig",recurringKey:"qonto"},
  ]) await budget(userId,x);
  await client.query(`update budget_entries set amount=452.01,potential_amount=452.01,category='Aides',bucket='Rentrées' where user_id=$1 and date between '2027-01-01' and '2027-01-31' and lower(trim(title))='caf' and not is_archived`,[userId]);

  const tenant=(await client.query("select id from tenants where user_id=$1 and lower(trim(name))='destin' limit 1",[userId])).rows[0];
  if(tenant){
    await client.query("update rent_payments set amount_due=350,amount_received=300,carry_over=0,is_paid=false,paid_date='2026-09-17',note='300 € reçus via Jerry' where user_id=$1 and tenant_id=$2 and year=2026 and month=9",[userId,tenant.id]);
    await client.query("update rent_payments set amount_due=400,amount_received=500,carry_over=50,is_paid=true,paid_date='2026-10-19',note='500 € reçus via Jerry' where user_id=$1 and tenant_id=$2 and year=2026 and month=10",[userId,tenant.id]);
    const nov=(await client.query("select id from rent_payments where user_id=$1 and tenant_id=$2 and year=2026 and month=11 order by id limit 1",[userId,tenant.id])).rows[0];
    if(nov) await client.query("update rent_payments set is_paid=false,paid_date=null,amount_due=350,amount_received=0,carry_over=0,note='Aucun règlement identifié pour novembre' where id=$1",[nov.id]);
    else await client.query("insert into rent_payments(user_id,tenant_id,month,year,is_paid,amount_due,amount_received,carry_over,note) values($1,$2,11,2026,false,350,0,0,'Aucun règlement identifié pour novembre')",[userId,tenant.id]);
    const dec=(await client.query("select id from rent_payments where user_id=$1 and tenant_id=$2 and year=2026 and month=12 order by id limit 1",[userId,tenant.id])).rows[0];
    if(dec) await client.query("update rent_payments set is_paid=false,paid_date='2026-12-11',amount_due=700,amount_received=60,carry_over=350,note='60 € reçus via Jerry / DESTIN ; reste du loyer et report encore dus' where id=$1",[dec.id]);
    else await client.query("insert into rent_payments(user_id,tenant_id,month,year,is_paid,paid_date,amount_due,amount_received,carry_over,note) values($1,$2,12,2026,false,'2026-12-11',700,60,350,'60 € reçus via Jerry / DESTIN ; reste du loyer et report encore dus')",[userId,tenant.id]);
    if(!(await client.query("select 1 from tenant_debts where user_id=$1 and tenant_id=$2 and lower(label)=lower('Ancienne dette Destin') and not is_paid",[userId,tenant.id])).rowCount) await client.query("insert into tenant_debts(user_id,tenant_id,label,amount,month,year,is_paid) values($1,$2,'Ancienne dette Destin',100,12,2026,false)",[userId,tenant.id]);
  }

  for(const x of [
    {aliases:["Apple Music"],title:"Apple Music",amount:5.99,dueDay:7,scope:"Personnel",account:"LCL courant",last:"2026-12-07",next:"2027-01-07"},
    {aliases:["Basic Fit","Basic fit"],title:"Basic Fit",amount:22.99,dueDay:13,scope:"Personnel",account:"LCL courant",last:"2026-11-13",next:"2026-12-13"},
    {aliases:["ChatGPT","ChatGPT Plus"],title:"ChatGPT",amount:22.40,dueDay:7,scope:"Personnel",account:"Revolut",last:"2026-12-07",next:"2027-01-07"},
    {aliases:["Claude"],title:"Claude",amount:21.60,dueDay:26,scope:"Personnel",account:"Revolut",last:"2026-11-26",next:"2026-12-26"},
    {aliases:["Google One","Google One / YouTube Premium"],title:"Google One / YouTube Premium",amount:10.99,dueDay:29,scope:"Personnel",account:"Revolut",last:"2026-11-29",next:"2026-12-29"},
    {aliases:["Internet"],title:"Internet",amount:38.98,dueDay:1,scope:"Personnel",account:"LCL courant",last:"2026-12-01",next:"2027-01-01"},
    {aliases:["Metal","Revolut métal","Revolut Metal"],title:"Revolut Metal",amount:18.99,dueDay:5,scope:"Personnel",account:"Revolut",last:"2026-12-05",next:"2027-01-05"},
    {aliases:["phone","Téléphone"],title:"Téléphone",amount:16.98,dueDay:3,scope:"Personnel",account:"LCL courant",last:"2026-12-03",next:"2027-01-03",note:"Base récurrente 16,98 € ; prélèvement SFR exceptionnel de décembre suivi dans Budget."},
    {aliases:["IONOS"],title:"IONOS",amount:1.20,dueDay:20,scope:"Business · GetYourWig",account:"Revolut",last:"2026-11-20",next:"2026-12-20"},
    {aliases:["Qonto"],title:"Qonto",amount:11.63,dueDay:29,scope:"Business · GetYourWig",account:"Revolut",last:"2026-11-29",next:"2026-12-29"},
    {aliases:["Meshy AI"],title:"Meshy AI",amount:22.80,dueDay:11,scope:"Personnel",account:"Revolut",last:"2026-12-11",next:"2027-01-11",lifecycle:"TO_CANCEL",note:"Dernier débit constaté : 22,80 € le 11/12/2026. À résilier."},
  ]) await sub(userId,x);

  const wigs=(await client.query("select id from businesses where user_id=$1 and lower(name)=lower('GetYourWig') limit 1",[userId])).rows[0];
  if(wigs){
    const aby=(await client.query("select id,amount_paid,converted_amount from business_transactions where user_id=$1 and business_id=$2 and lower(title)=lower('Aby ballancourt') and status='active' limit 1",[userId,wigs.id])).rows[0];
    if(aby && Number(aby.amount_paid)<Number(aby.converted_amount??170)){
      const remaining=Math.round((Number(aby.converted_amount??170)-Number(aby.amount_paid))*100)/100;
      await client.query(`insert into business_payments(user_id,business_id,transaction_id,amount_original,currency,exchange_rate,amount_reporting,reporting_currency,date,method,note) values($1,$2,$3,$4,'EUR',1,$4,'EUR','2026-11-06','Virement','Reste de la wig Ballancourt — Christella')`,[userId,wigs.id,aby.id,remaining]);
      await client.query("update business_transactions set amount_paid=coalesce(converted_amount,amount),payment_status='paid' where id=$1",[aby.id]);
    }
    await addTx(userId,wigs.id,{title:"Vente Wig — Grace",amount:170,type:"revenu",date:"2026-09-22",category:"Vente",kind:"sale",note:"Paiement Grace confirmé, référence Wig."});
    await addTx(userId,wigs.id,{title:"INPI — création entreprise",amount:21.74,type:"depense",date:"2026-11-13",category:"Frais de création",kind:"expense",note:"Formalité GetYourWig."});
    await addTx(userId,wigs.id,{title:"IONOS — novembre",amount:1.20,type:"depense",date:"2026-11-20",category:"Abonnement",kind:"expense",note:"Abonnement business."});
    await addTx(userId,wigs.id,{title:"Qonto — novembre",amount:11.63,type:"depense",date:"2026-11-29",category:"Abonnement",kind:"expense",note:"Abonnement business."});
    await client.query("update finance_projects set status='ACTIVE',note='Business Wigs actif ; ventes et paiements réconciliés au 15/12/2026.',updated_at=now() where user_id=$1 and name='Get Your Wig'",[userId]);
  }

  let d=await client.query("select id from businesses where user_id=$1 and lower(name)=lower('Distributeurs automatiques') limit 1",[userId]);
  if(!d.rows[0]) d=await client.query(`insert into businesses(user_id,name,type,icon,color_hex,note,is_active,module_clients,module_suppliers,module_stock,module_purchases,module_sales,module_reservations,module_services,module_tasks,module_payments,module_documents,module_kpi,template,reporting_currency,default_purchase_currency,default_sale_currency) values($1,'Distributeurs automatiques','Business simple','store','#16A34A','Projet distributeurs automatiques',true,false,true,true,true,true,false,false,true,true,false,true,'commerce','EUR','EUR','EUR') returning id`,[userId]);
  const did=d.rows[0].id;
  if(!(await client.query("select 1 from business_transactions where user_id=$1 and business_id=$2 and lower(title)=lower('Alibaba — première partie') and date='2026-11-16' limit 1",[userId,did])).rowCount){
    const id=(await client.query(`insert into business_transactions(user_id,business_id,title,type,amount,category,date,note,transaction_kind,original_amount,original_currency,exchange_rate,converted_amount,reporting_currency,exchange_rate_date,discount,payment_status,amount_paid,status) values($1,$2,'Alibaba — première partie','depense',2760.24,'Achat / équipement','2026-11-16','Première partie payée. Deuxième partie attendue vers janvier 2027, montant à confirmer.','purchase',2760.24,'EUR',1,2760.24,'EUR','2026-11-16',0,'paid',2760.24,'active') returning id`,[userId,did])).rows[0].id;
    await client.query(`insert into business_transaction_lines(user_id,business_id,transaction_id,description,quantity,unit_price_original,original_currency,exchange_rate,unit_price_reporting,unit_cost_reporting,line_total_reporting,stock_effect) values($1,$2,$3,'Commande Alibaba — distributeurs',1,2760.24,'EUR',1,2760.24,0,2760.24,0)`,[userId,did,id]);
    await client.query(`insert into business_payments(user_id,business_id,transaction_id,amount_original,currency,exchange_rate,amount_reporting,reporting_currency,date,method,note) values($1,$2,$3,2760.24,'EUR',1,2760.24,'EUR','2026-11-16','Carte','Paiement Alibaba constaté sur Revolut')`,[userId,did,id]);
  }
  const old=(await client.query("select id from finance_projects where user_id=$1 and name='Zhongda' limit 1",[userId])).rows[0];
  if(old) await client.query(`update finance_projects set name='Distributeurs automatiques',status='ACTIVE',note='Commande Alibaba : 2 760,24 € payés le 16/11/2026. Deuxième partie prévue en janvier 2027 ; montant à confirmer.',updated_at=now() where id=$1`,[old.id]);
  else await client.query(`insert into finance_projects(user_id,name,kind,status,note) values($1,'Distributeurs automatiques','BUSINESS','ACTIVE','Commande Alibaba : 2 760,24 € payés le 16/11/2026. Deuxième partie prévue en janvier 2027 ; montant à confirmer.') on conflict(user_id,name) do update set status='ACTIVE',note=excluded.note,updated_at=now()`,[userId]);

  await client.query("update trips set is_completed=true where user_id=$1 and end_date<'2026-12-15'",[userId]);
  await client.query("update finance_projects set status='COMPLETED',exclude_from_average=true,updated_at=now() where user_id=$1 and kind='TRAVEL' and end_date<'2026-12-15'",[userId]);

  const c=(await client.query(`select (select round(coalesce(sum(balance),0),2) from finance_accounts where user_id=$1 and include_in_cash) cash,(select count(*) from finance_accounts where user_id=$1 and include_in_cash) cash_accounts,(select count(*) from subscriptions where user_id=$1 and is_active and lower(trim(title))='apple music') apple_music_active,(select coalesce(sum(amount_received),0) from rent_payments p join tenants t on t.id=p.tenant_id where p.user_id=$1 and lower(trim(t.name))='destin' and p.year=2026 and p.month=12) destin_dec_received,(select count(*) from businesses where user_id=$1 and lower(name)=lower('Distributeurs automatiques')) distributor_business,(select count(*) from business_transactions bt join businesses b on b.id=bt.business_id where bt.user_id=$1 and lower(b.name)=lower('GetYourWig') and lower(bt.title)=lower('Aby ballancourt') and bt.payment_status='paid') aby_paid`,[userId])).rows[0];
  if(Number(c.cash)!==5287.07||Number(c.cash_accounts)!==5||Number(c.apple_music_active)!==1||Number(c.destin_dec_received)!==60||Number(c.distributor_business)!==1||Number(c.aby_paid)!==1) throw new Error("Budgy reconciliation validation failed: "+JSON.stringify(c));

  await client.query("commit");
  console.log("BUDGY_DECEMBER_2026_RECONCILIATION_OK",JSON.stringify(c));
}catch(error){
  await client.query("rollback").catch(()=>undefined);
  console.error("BUDGY_DECEMBER_2026_RECONCILIATION_FAILED",error);
  process.exitCode=1;
}finally{
  await client.end();
}
