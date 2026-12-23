import { WorkspaceBrandComponent } from './workspace-brand.component';
import type { HubCompany } from './hub-api.service';
import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { catchError, EMPTY, from, switchMap } from 'rxjs';
import { HubApiService } from './hub-api.service';
import { HubAuthService } from './hub-auth.service';

interface StockItem { id:string; tag:string; name:string; status:string; unit:string|null; minimum:string|null; balance:string }
interface Movement { id:string; itemId:string; kind:string; delta:string; effectiveOn:string; reason:string; jobId:string|null; repairId:string|null; expenseId:string|null; targetId:string|null }
interface Register { items:StockItem[]; movements:Movement[]; jobs:{id:string}[]; repairs:{id:string;name:string;description:string}[]; expenses:{id:string;description:string}[] }
function today() { return new Date().toISOString().slice(0,10); }
function milli(value:string):number|null {
  if(!/^\d{1,7}(\.\d{1,3})?$/.test(value)) return null;
  const [whole,fraction='']=value.split('.');
  const n=Number(whole)*1000+Number(fraction.padEnd(3,'0'));
  return n<=1000000000 ? n : null;
}
function format(value:string) { return (Number(value)/1000).toLocaleString('en-US',{maximumFractionDigits:3}); }
@Component({
  selector:'app-stock-workspace', standalone:true, imports: [WorkspaceBrandComponent, FormsModule,RouterLink],
  templateUrl:'./stock-workspace.component.html',
  changeDetection:ChangeDetectionStrategy.OnPush,
})
export class StockWorkspaceComponent {
  protected readonly identity = signal<HubCompany | null>(null);
  private readonly api=inject(HubApiService);
  private readonly auth=inject(HubAuthService);
  private readonly route=inject(ActivatedRoute);
  private readonly destroy=inject(DestroyRef);
  protected readonly company=signal('');
  protected readonly data=signal<Register|null>(null);
  protected readonly selected=signal('');
  protected readonly error=signal('');
  protected readonly message=signal('');
  protected readonly busy=signal(false);
  protected readonly fmt=format;
  protected form={kind:'setup',unit:'',minimum:'0',quantity:'',direction:'increase',effectiveOn:today(),reason:'',jobId:'',repairId:'',expenseId:'',targetId:''};
  private pending:{payload:string;id:string}|null=null;
  constructor() {
    this.route.paramMap.pipe(switchMap(p=>{
      const company=p.get('companyId')||'';
      this.identity.set(null);
      this.company.set(company); this.data.set(null); this.selected.set(''); this.error.set('');
      return from(this.auth.initialize()).pipe(switchMap(()=>this.api.companies()),switchMap(list=>{
        const active = list.companies.find(c=>c.id===company && c.role==='owner');
        this.identity.set(active ?? null);
        if(!active) { this.error.set('You do not have access to this workspace.'); return EMPTY; }
        return this.api.get<Register>(this.base());
      }),catchError(()=>{this.error.set('Could not load stock.');return EMPTY;}));
    }),takeUntilDestroyed(this.destroy)).subscribe(v=>this.data.set(v));
  }
  private base() { return '/inventory/postgres/companies/'+encodeURIComponent(this.company())+'/stock'; }
  protected current() { return this.data()?.items.find(i=>i.id===this.selected()); }
  protected select(id:string) {
    this.selected.set(id); this.pending=null; this.error.set(''); this.message.set('');
    this.form={kind:this.current()?.unit ? 'opening':'setup',unit:'',minimum:'0',quantity:'',direction:'increase',effectiveOn:today(),reason:'',jobId:'',repairId:'',expenseId:'',targetId:''};
    if(this.current()?.unit && this.data()?.movements.some(m=>m.itemId===id)) this.form.kind='receipt';
  }
  protected history() { return this.data()?.movements.filter(m=>m.itemId===this.selected()).slice().reverse()||[]; }
  protected low(i:StockItem) { return i.minimum!==null && Number(i.balance)<=Number(i.minimum); }
  protected submit() {
    if(this.busy() || !this.current()) return;
    this.error.set('');this.message.set('');
    const f=this.form, n=milli(f.kind==='setup'?f.minimum:f.quantity);
    if((f.kind!=='reversal' && n===null) || (f.kind==='setup' && !f.unit.trim()) ||
      (f.kind!=='setup' && (!f.reason.trim() || !f.effectiveOn)) ||
      (['return','reversal'].includes(f.kind) && !f.targetId)) { this.error.set('Check the quantity and required fields.'); return; }
    const payload={kind:f.kind,unit:f.unit,minimum:n,quantity:n,direction:f.direction,effectiveOn:f.effectiveOn,reason:f.reason,
      jobId:f.kind==='use'?f.jobId:null,repairId:f.kind==='use'?f.repairId:null,expenseId:f.kind==='receipt'?f.expenseId:null,targetId:f.targetId};
    const key=JSON.stringify({item:this.selected(),...payload});
    if(this.pending?.payload!==key) this.pending={payload:key,id:crypto.randomUUID()};
    this.busy.set(true);
    this.api.post(this.base()+'/'+this.selected()+'/commands',{...payload,id:this.pending.id}).pipe(
      switchMap(()=>{this.pending=null; return this.api.get<Register>(this.base());}),
      takeUntilDestroyed(this.destroy)
    ).subscribe({next:v=>{this.data.set(v);this.busy.set(false);this.message.set('Stock saved.');this.selectAfterSave();},
      error:()=>{this.busy.set(false);this.error.set('Could not confirm the save. Check the details or retry the same request.');}});
  }
  private selectAfterSave() {
    const msg=this.message(); this.select(this.selected()); this.message.set(msg);
  }
  protected reload() {
    this.api.get<Register>(this.base()).pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next:v=>{this.data.set(v);this.error.set('');},error:()=>this.error.set('Could not load stock.')
    });
  }
}
