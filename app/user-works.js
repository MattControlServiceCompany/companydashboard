// app/user-works.js - the works that a person starts and that can run for minutes: many files, PDF uploads between the saves.
//
// app/db.js sends a save to all users only when a user action is behind it, and a click counts for two minutes. A save that comes
// later in one of these works would stay in this browser only. DB.userWork (app/db.js) keeps the action of the click until the work
// ends. A new work of this kind gets a line here. A work that the page starts by itself does not belong here: it names an
// "auto: ..." cause at its own save. This file loads after the files that hold the functions.
[
  ['Bills: save all selected bills', 'saveQueuedBills'],
  ['Bills: save all bills of the file', 'savePDFAllBills'],
  ['Bills: save all bills of the buildings', 'confirmMultiBuildingSave'],
  ['Bills: save one bill of the buildings', '_mbSaveRowClick'],
  ['Bills: save to the matched meters', 'confirmAutoAssign'],
  ['Bills: update all bills that are already saved', '_dupBulkAction'],
  ['Bills: overwrite a saved bill', 'overwriteDupBill'],
  ['Bills: merge into a saved bill', 'mergeDupBill'],
  ['Bills: attach the PDF to a saved bill', 'attachOnlyDupBill'],
  ['Bills: attach PDFs to bills', 'bpaSave'],
  ['Bills: apply the corrections', '_bcrApplyClicked'],
  ['Bills: assign all saved bills', 'autoAssignAllSavedBills'],
  ['Site: compact the PDF storage', 'compactPdfStorageUI'],
].forEach(function (work) {
  window[work[1]] = DB.userWork(work[0], window[work[1]]);
});
