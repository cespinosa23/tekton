// Whether a record's address was entered in the structured fields. Country
// alone doesn't count: it defaults to "Philippines" on every record, so older
// ones whose real address is only in the free-text `address` column would
// otherwise show just "Philippines".
const hasStructuredAddress = (o) =>
  [o.address_line1, o.address_line2, o.city, o.state_province, o.postal_code].some(Boolean)

// Joins structured address fields (address_line1/2, city, state_province, postal_code,
// country) for display; falls back to the old free-text `address` column for records
// that haven't been re-entered into the new fields yet. Shared by Company and Project.
export function formatAddress(o) {
  if (!o) return ''
  if (!hasStructuredAddress(o) && o.address) return o.address
  return [o.address_line1, o.address_line2, o.city, o.state_province, o.postal_code, o.country].filter(Boolean).join(', ')
}

// Same structured fields as formatAddress, but arranged as document-style lines:
// Line 1, Line 2 (omitted if empty), then City, Province, Postal, Country on one line.
// Falls back to the legacy `address` column (as a single line) if none of the
// structured fields are set. Used for Preview/PDF/DOCX/print output.
export function formatAddressLines(o) {
  if (!o) return []
  if (!hasStructuredAddress(o) && o.address) return [o.address]
  const cityLine = [o.city, o.state_province, o.postal_code, o.country].filter(Boolean).join(', ')
  return [o.address_line1, o.address_line2, cityLine].filter(Boolean)
}

// formatAddressLines joined with '\n' — the multi-line convention this codebase's
// PDF/DOCX renderers already split on (see toPdf.js/toDocx.js addressBlock).
export function formatAddressBlock(o) {
  return formatAddressLines(o).join('\n')
}

// Maps a Quotation's addressee_* columns into the generic structured-address shape
// so formatAddress/formatAddressLines/formatAddressBlock can be reused for it.
export function addresseeAddress(quote) {
  if (!quote) return {}
  return {
    address_line1: quote.addressee_address_line1,
    address_line2: quote.addressee_address_line2,
    city: quote.addressee_city,
    state_province: quote.addressee_state_province,
    postal_code: quote.addressee_postal_code,
    country: quote.addressee_country,
    address: quote.addressee_address,
  }
}
