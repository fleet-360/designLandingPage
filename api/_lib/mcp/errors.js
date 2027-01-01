// A failure the model should read and act on: its code, and what to do about it.
const HELP = {
  not_found: "No such record. Take the id from a list or a search.",
  bad_id: "Ids are the long ones from the lists, not a name or a number.",
  forbidden: "This person's sign-in does not include this.",
  managers_only: "Only a manager may do this.",
  signed_out: "The connection's sign-in is no longer valid. Disconnect and connect again in Claude.",
  already_signed: "The client already signed. What was signed is never changed.",
  already_approved: "The client already approved this order. Changing it takes the approval back: use reopen_deal.",
  already_paid: "It is already paid.",
  already_booked: "The client booked a time through the link, and it is in the calendar. It is not changed from here.",
  canceled: "It was canceled.",
  not_signed: "The deal is not signed yet.",
  bad_payments_sum: "The payments must add up exactly to the price before VAT.",
  bad_first_charge_date: "A monthly service needs the date of its first charge (service.first_charge_date).",
  bad_regular_price: "An introductory price needs the regular monthly price after it.",
  bad_switch_date_order: "The introductory price must end after the first charge.",
  bad_list_price: "The price before discount must be higher than the price.",
  bad_client_email: "The client has no valid email address.",
  no_email: "There is no address or phone number to send to.",
  doc_number_taken: "Another payment already has this document number.",
  kaspit_doc_linked: "Another payment is already linked to this Kaspit document.",
  not_restorable: "This change cannot be undone (or was already).",
  slug_taken: "Another page already uses this address.",
  bad_slug: "An address has small English letters, digits and hyphens, and ends with a year, like acme-plan-2027.",
  bad_html: "The page must be a whole HTML document that starts with <!DOCTYPE html>.",
  bad_status: "Its current status does not allow this.",
  no_card: "The client has not set a card yet.",
  not_configured: "This part of the system is not set up on the server.",
  server_error: "The server failed. Nothing tells whether the change was saved: read the record before trying again.",
};

export class ToolError extends Error {
  constructor(code, status = 400, help = HELP[code]) {
    super(help ? `${code}: ${help}` : code);
    this.code = code;
    this.status = status;
  }
}
