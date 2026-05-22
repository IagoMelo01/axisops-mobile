import outboxService from './outboxService';
import processChecklistSubmission from './processors/checklist';
import processAuthRevalidation from './processors/authRevalidation';
import processFuelSubmission from './processors/fuel';
import processExpenseSubmission from './processors/expense';
import processRdaSubmission from './processors/rda';

outboxService.registerProcessor('fuel', processFuelSubmission);
outboxService.registerProcessor('expense', processExpenseSubmission);
outboxService.registerProcessor('checklist', processChecklistSubmission);
outboxService.registerProcessor('rda', processRdaSubmission);
outboxService.registerProcessor('authRevalidation', processAuthRevalidation);
