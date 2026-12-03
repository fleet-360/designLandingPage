-- "ללא תשלום" (payment_method 'none') is gone: it only ever meant "not paid yet", which is what paying by card
-- through the link already shows (טרם שולם). Requests marked that way go back to paying through the link.
UPDATE sales.discovery SET show_payment = true, payment_method = NULL, updated_at = now()
 WHERE payment_method = 'none' AND paid_at IS NULL;
