-- Relleno retroactivo de "Fecha de fin del contrato" para el personal de
-- Montes de María Bolívar (contratos LIN-017-2026 a LIN-088-2026), según la
-- plantilla de invitación directa: todos inician el 1/11/2026 y terminan el
-- 31/12/2026, salvo LIN-088-2026 que inicia el 15/11/2026 (mismo fin).
-- Solo toca fecha_fin -- no pisa fecha_inicio ni ningún otro campo ya
-- guardado en la app. Deja huella en contratista_historial, igual que un
-- cambio hecho desde la ficha. Es seguro correrlo más de una vez: el
-- IS DISTINCT FROM evita duplicar la entrada de historial si ya se corrió.
--
-- Requiere la migración 066 (contratista_historial) ya ejecutada.
WITH contratos AS (
  SELECT * FROM (VALUES
    ('LIN-017-2026'), ('LIN-018-2026'), ('LIN-019-2026'), ('LIN-020-2026'), ('LIN-021-2026'),
    ('LIN-022-2026'), ('LIN-023-2026'), ('LIN-024-2026'), ('LIN-025-2026'), ('LIN-026-2026'),
    ('LIN-027-2026'), ('LIN-028-2026'), ('LIN-029-2026'), ('LIN-030-2026'), ('LIN-031-2026'),
    ('LIN-032-2026'), ('LIN-033-2026'), ('LIN-034-2026'), ('LIN-035-2026'), ('LIN-036-2026'),
    ('LIN-038-2026'), ('LIN-039-2026'), ('LIN-040-2026'), ('LIN-041-2026'), ('LIN-042-2026'),
    ('LIN-043-2026'), ('LIN-044-2026'), ('LIN-045-2026'), ('LIN-046-2026'), ('LIN-047-2026'),
    ('LIN-048-2026'), ('LIN-049-2026'), ('LIN-050-2026'), ('LIN-051-2026'), ('LIN-052-2026'),
    ('LIN-053-2026'), ('LIN-054-2026'), ('LIN-055-2026'), ('LIN-056-2026'), ('LIN-057-2026'),
    ('LIN-058-2026'), ('LIN-059-2026'), ('LIN-060-2026'), ('LIN-061-2026'), ('LIN-062-2026'),
    ('LIN-063-2026'), ('LIN-064-2026'), ('LIN-065-2026'), ('LIN-066-2026'), ('LIN-067-2026'),
    ('LIN-068-2026'), ('LIN-069-2026'), ('LIN-070-2026'), ('LIN-071-2026'), ('LIN-072-2026'),
    ('LIN-087-2026'), ('LIN-088-2026')
  ) AS x(numero_contrato)
), previo AS (
  SELECT c.contratista_id, c.fecha_fin AS antes
  FROM contratistas c JOIN contratos ct ON ct.numero_contrato = c.numero_contrato
  WHERE c.fecha_fin IS DISTINCT FROM '2026-12-31'::date
), actualizado AS (
  UPDATE contratistas c SET fecha_fin = '2026-12-31'::date, updated_at = NOW()
  FROM previo p
  WHERE c.contratista_id = p.contratista_id
  RETURNING c.contratista_id
)
INSERT INTO contratista_historial (contratista_id, autor_email, detalle, cambios)
SELECT p.contratista_id, NULL, 'Relleno de fecha de fin (plantilla de invitación directa, migración 067)',
  jsonb_build_array(jsonb_build_object('campo', 'fechaFin', 'antes', p.antes, 'despues', '2026-12-31'))
FROM previo p JOIN actualizado a ON a.contratista_id = p.contratista_id;
