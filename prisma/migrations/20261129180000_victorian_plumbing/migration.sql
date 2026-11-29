-- Victorian Plumbing (radiators, towel rails) as a merchant for supplier prices.
-- Additive: no rows are changed or removed. The supplier check is widened (every old value stays allowed).

ALTER TABLE "TakeoffSupplierLink" DROP CONSTRAINT IF EXISTS "TakeoffSupplierLink_supplier_check";
ALTER TABLE "TakeoffSupplierLink" ADD CONSTRAINT "TakeoffSupplierLink_supplier_check" CHECK ("supplier" IN (
  'SELCO', 'BUILDER_DEPOT', 'TOOLSTATION', 'SCREWFIX', 'TRAVIS_PERKINS', 'WICKES', 'JEWSON', 'B_AND_Q', 'MKM', 'CITY_PLUMBING', 'CEF', 'TOPPS_TILES', 'JJ_ROOFING', 'FH_BRUNDLE', 'VICTORIAN_PLUMBING'));
