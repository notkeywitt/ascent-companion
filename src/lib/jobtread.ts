/**
 * JobTread Pave API client — the verified calls behind the assistant tool.
 *
 * Every query/mutation here was confirmed live against the Pave API in July 2026
 * (see ascent-appscript/CLAUDE.md "Assistant-tool findings" and the `_invp*`
 * probes in Diagnostics.js). Field names marked TODO are NOT yet verified — do
 * not ship them until confirmed (probe-first rule).
 *
 * The grant key stays server-side. Import this only from server code / route
 * handlers, never from the browser.
 */

// The client is split into one file per section under ./jobtread/. Callers
// keep importing from here; this file re-exports exactly the names it always
// exported.

export {
  pave,
  clearJtRefCache,
  clearJobCostCaches,
  PaveTooManyPagesError,
  pageEach,
  pageAll,
} from "./jobtread/core";
export type {
  PaveConfig,
  PageWalk,
} from "./jobtread/core";
export { getRecentActivityByJob } from "./jobtread/recentActivity";
export {
  getDraftBills,
  getAllDraftBills,
  getBillDetail,
  getBillDetailForArchive,
  getBillJournalSnapshot,
  setBillFields,
  getQboPushTarget,
  getBillFiles,
  getJobFiles,
  getJobPlans,
  getFileById,
  setBillIssueDate,
  setBillDueDate,
  setBillExternalId,
  setBillTax,
  setBillStatus,
  getDraftVendorBillCount,
  budgetCodeMaps,
  getJobBudget,
  getTimeTrackableLeaves,
  timeTrackableLeaves,
  resolveTimeTrackableLeaf,
  pickTimeLeaf,
  getSalesTaxLeafId,
  getSalesTaxByDoc,
  getWarrantyByDoc,
  getCostToComplete,
} from "./jobtread/codingQueue";
export type {
  DraftBill,
  BillLine,
  BillDetail,
  BillFile,
  JobFile,
  JobPlan,
  BudgetItem,
  TimeLeafResolution,
  CostToComplete,
} from "./jobtread/codingQueue";
export {
  getUntaxedLines,
  isDivisionLevelCode,
  getJobCostDetail,
  getJobCostContributors,
  getJobBillsForMonth,
  getJobTimeEntriesForMonth,
  getOrgTimeEntriesForMonth,
  getBillLinesForJob,
  getJobs,
  getUserJobIds,
  getJobPhaseMap,
} from "./jobtread/jobCostDetail";
export type {
  CostLine,
  CostTypeSplit,
  CostCodeRow,
  CostDivisionRow,
  BudgetBasis,
  JobCostDetail,
  CostCodeBillContributor,
  CostCodeTimeContributor,
  JobCostContributors,
  MonthBill,
  MonthTimeEntry,
  OrgMonthTimeEntry,
  JobBillLine,
  JobRef,
} from "./jobtread/jobCostDetail";
export {
  getJobBoard,
  getJobGantt,
  getLatestJobForUser,
  getVendors,
  getVendorAddresses,
  getVendorEmails,
  getVendorCoiFields,
  getVendorBills,
  getVendorDetail,
  findContacts,
  getJobVendors,
  getJobSpecifications,
  getRecentVendorBills,
  getBillsByNumber,
  getOrgUsers,
  getOrgTimeEntryTypeNames,
  getMembershipRates,
  updateMembershipRates,
  updateLine,
  createLine,
  getLineJournalSnapshot,
  deleteLine,
  combineLines,
  BILL_LINE_IS_TAXABLE,
  getVendorBillCounts,
} from "./jobtread/homeJobBoard";
export type {
  VendorRef,
  VendorEmailRow,
  VendorCoiFields,
  VendorBillRow,
  VendorContact,
  VendorDetail,
  ContactMatch,
  RecentVendorBill,
  VendorBillMatch,
  PayType,
  UserRef,
} from "./jobtread/homeJobBoard";
export {
  getMonthlyBills,
} from "./jobtread/invoiceStaging";
export {
  INVOICE_DRAFT_NAME,
  INVOICE_DRAFT_DUE_DAYS,
  buildInvoiceDraft,
  prepareInvoiceDraft,
  sendInvoiceDraft,
} from "./jobtread/invoiceDraft";
export type {
  DraftBillLine,
  DraftLeaf,
  InvoiceDraftSource,
  InvoiceDraftPlan,
} from "./jobtread/invoiceDraft";
export {
  findJobDraftInvoices,
  readDraftInvoice,
  prepareDraftUpdate,
  sendDraftUpdate,
} from "./jobtread/invoiceDraftUpdate";
export type { DraftUpdatePlan, DraftUpdateResult, OffLine } from "./jobtread/invoiceDraftUpdate";
export { prepareInvoiceConnect, sendInvoiceConnect } from "./jobtread/invoiceConnect";
export type { ConnectPlan, ConnectResult } from "./jobtread/invoiceConnect";
export { checkDraftInvoice, compareDraft, listDraftInvoices } from "./jobtread/invoiceDrift";
export type { DriftMark, DriftReason, InvoiceDrift } from "./jobtread/invoiceDrift";
export { getInvoicePno } from "./jobtread/invoicePno";
export type {
  StageLine,
  MonthlyStaging,
  CsiAmount,
  UninvoicedBillRef,
  UninvoicedTimeEntryRef,
  UninvoicedBillLine,
  UninvoicedBills,
  InvoicePreviewMeta,
} from "./jobtread/invoiceStaging";
export {
  CF_COST_CODES,
  qboDocumentTypeFor,
  QBO_EXPENSE_ACCOUNT_ID,
  QBO_SUNSET_EXPENSE_ACCOUNT_ID,
  isSunsetVendor,
  expenseAccountFor,
  sunsetDocName,
  splitSunsetLines,
  sunsetCreditExternalId,
  createSunsetCredit,
  sunsetSwitchBlocker,
  getDraftSunsetBills,
  isExpenseDoc,
  approvalKind,
  sunsetApprovalFields,
  sunsetCreditStuck,
  getSunsetCreditsNotInQbo,
  SUNSET_CREDIT_APPROVED_DAYS,
  SUNSET_CREDIT_PENDING_DAYS,
  createVendorBill,
  replaceBillLines,
  replaceStoppedMessage,
  createVendorEstimate,
  findNewJobBillByExternalId,
  getLastAmazonBillMonth,
  findBillByExternalId,
  findBillMatchByExternalId,
  isVoidedInQuickBooks,
  findExistingExternalIds,
  getJobHeaderInfo,
  resolveShopJobId,
  BUYBACK_CSI,
} from "./jobtread/billIngestion";
export type {
  NewBillLine,
  CreateVendorBillArgs,
  BillType,
  SunsetDocName,
  SunsetSwitchTarget,
  DraftSunsetBill,
  BuybackLineArgs,
} from "./jobtread/billIngestion";
export {
  SUNSET_STATEMENT_CSI,
  SUNSET_STATEMENT_COST_TYPE,
  isSunsetStatementBill,
  resolveSunsetStatementLeaf,
  getSunsetStatementBills,
  getSunsetStatementBillStates,
  readSunsetMonthInvoices,
  findStatementJobCredits,
  applyCreditAdjustment,
  setStatementCreditNotBillable,
  resolveJobLeaf,
  isVendorInvoiceNumber,
  legacyBuybackExternalId,
  buybackExternalIdFor,
  buybackLine,
  attachFileToDocument,
  deleteDocumentFile,
  getUninvoicedBills,
  getMonthlyInvoiceJobs,
  getOpenCustomerInvoices,
  getJobClientDocuments,
  getMonthlyInvoiceTime,
  getAllBillsForMonth,
  getInvoiceReconciliation,
} from "./jobtread/sunsetStatements";
export type {
  SunsetStatementBillState,
  SunsetMonthInvoice,
  StatementJobCredit,
  MonthlyInvoiceJob,
  OpenInvoiceRow,
  ClientDocRow,
  AllJobsBill,
  InvoiceRef,
  InvoiceReconciliation,
} from "./jobtread/sunsetStatements";
export {
  JT_ORG_TZ,
  orgLocalToJtIso,
  jtIsoToOrgLocal,
  orgMonthWindow,
  getJobTimeLines,
  createTimeEntry,
  getTimeEntryJournalSnapshot,
  updateTimeEntry,
  deleteTimeEntry,
  getTimeEntryOwner,
  getTimeEntrySpan,
  getUserTimeEntries,
  getOpenTimeEntries,
  getOrgTimeEntries,
  getTimeEntriesForExport,
} from "./jobtread/timeEntries";
export type {
  JobTimeLine,
  CreateTimeEntryArgs,
  TimeEntrySpan,
  UserTimeEntry,
  OpenTimeEntry,
  OrgTimeEntry,
  ExportTimeEntry,
} from "./jobtread/timeEntries";
export {
  getMembersByEmail,
  findMemberByEmail,
  getOpenToDos,
  getOpenToDosCached,
  getRecentJobToDos,
  getScheduledTasks,
  getJobSchedule,
  getJobNotes,
  getBoughtLines,
  getJobScopeLines,
  createToDo,
  OFFICE_JOB_ID,
  getToDoJobId,
  getTaskForEdit,
  bustTaskCaches,
  updateToDo,
  deleteToDo,
  getUpcomingScheduleTasks,
} from "./jobtread/tasks";
export type {
  OpenToDo,
  MemberRef,
  JobScheduleItem,
  JobNote,
  BoughtLine,
  ScopeLine,
  NewToDo,
  ToDoPatch,
  ScheduleTask,
} from "./jobtread/tasks";
export {
  TASK_DOC_TYPES,
  getTaskLinkedDocuments,
  getJobDocumentsToLink,
  getDocumentForLink,
  getTaskName,
  getDocumentDetail,
  canAttach,
  onlyTaskChanged,
  setDocumentTask,
} from "./jobtread/taskDocuments";
export type { TaskDocType, TaskDocument, DocForLink, DocDetail, DocLine } from "./jobtread/taskDocuments";
export {
  getJobAccessFor,
  grantJobAccess,
  revokeJobAccess,
} from "./jobtread/jobAccess";
export type {
  JobAccessRow,
} from "./jobtread/jobAccess";
export {
  getJobCustomerContacts,
  getMonthBillAccess,
  grantDocumentAccess,
  grantSoleContactAccess,
  getDocumentAccess,
} from "./jobtread/documentAccess";
export type {
  CustomerContact,
  DocAccessRow,
} from "./jobtread/documentAccess";
export {
  getJobDepositInputs,
} from "./jobtread/jobDeposits";
export type {
  ClientPaymentRow,
  JobDepositRead,
} from "./jobtread/jobDeposits";
export {
  getInvoiceForDraw,
  resolveDepositLeaf,
  writeDepositDraw,
} from "./jobtread/depositDraws";
export type {
  DepositDrawTarget,
  DepositDrawResult,
} from "./jobtread/depositDraws";
export {
  getInvoiceRefs,
  getInvoiceStatuses,
} from "./jobtread/clientInvoiceRefs";
export type {
  PackageInvoice,
} from "./jobtread/clientInvoiceRefs";
export { getMonthInvoiceDetails } from "./jobtread/clientInvoiceDetail";
export { getInvoicedJobIds } from "./jobtread/invoicedJobs";
export type { MonthInvoice } from "./jobtread/clientInvoiceDetail";
export {
  uploadFileToJobFolder,
  uploadFileToFolder,
  getJobFilesById,
  getInvoicesForPayment,
  recordInvoicePayments,
} from "./jobtread/depositChecks";
export type {
  RecordedPayment,
} from "./jobtread/depositChecks";
export { getLswddStatementBills } from "./jobtread/lswddBills";
export type { LswddBill, LswddStatementBills } from "./jobtread/lswddBills";
export { getYearRibbonRows } from "./jobtread/yearRibbon";
export { getUnpaidBillsSince } from "./jobtread/unpaidBills";
export { getResearchSubject } from "./jobtread/leadResearch";
export type { ResearchSubject } from "./jobtread/leadResearch";
export { getArtRows } from "./jobtread/artCloud";
export { getVendorMonthDocs, cloneVendorDocument } from "./jobtread/billClone";
export { getClientBudgetInputs } from "./jobtread/clientBudget";
export type { ClientBudgetRead } from "./jobtread/clientBudget";
export { createChangeOrder, getChangeOrderForm, getChangeOrderLog } from "./jobtread/changeOrders";
export type { CoFormData } from "./jobtread/changeOrders";
export { getWaiverBills } from "./jobtread/lienWaiverBills";
export type { WaiverBill } from "./jobtread/lienWaiverBills";
