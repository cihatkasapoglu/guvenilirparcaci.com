-- Allow the WhatsApp intake Edge Function (service_role) to read vehicle type
-- names while resolving a vehicle model from the incoming listing title.
grant select on table public.vehicle_types to service_role;
