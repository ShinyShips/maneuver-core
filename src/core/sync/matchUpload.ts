// Each match writes both a canonical document and a change, plus one shared cursor.
// Keep the queue acknowledgement boundary aligned with the Firebase transaction.
export const MATCH_UPLOAD_BATCH_SIZE = 4;
