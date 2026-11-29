-- Google Maps lookups widen where the close view shows too few businesses (src/lib/scans/maps-zoom.ts).
-- The zoom each point was finally asked at is stored, so a point searched over a wider area is labelled
-- as such and is not compared one to one with a point searched at the close view.
-- Null: a point stored before 29 Nov 2026, or not a Maps point; those were all asked at zoom 15.
alter table public.scan_points add column zoom smallint check (zoom is null or (zoom between 3 and 21));
comment on column public.scan_points.zoom is 'Google Maps zoom of the lookup that produced this point (null = 15, before zoom was recorded).';

notify pgrst, 'reload schema';
