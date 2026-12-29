-- Relleno retroactivo de contratistas.carpeta_drive (proyecto "UP M Maria
-- Bolivar", proyecto_id 9) con la carpeta de cada persona dentro de la
-- carpeta raíz de Drive "UP Carmen de Bolívar" (municipio > rol > persona),
-- cruzada por nombre contra la lista de contratistas del proyecto (fuera de
-- esta migración, para no dejar nombres en el repo -- es público).
--
-- Nota: algunas personas tienen DOS registros en contratistas (uno con
-- cédula y datos completos, y otro más reciente en MAYÚSCULAS sin cédula:
-- ids 212 a 221). Este relleno solo toca el registro completo de cada
-- persona -- los duplicados en mayúsculas se quedan sin carpeta asignada, a
-- la espera de que alguien decida si se fusionan o se eliminan.
--
-- Es seguro correrlo más de una vez: el IS DISTINCT FROM evita duplicar la
-- entrada de historial si ya se corrió.
WITH carpetas AS (
  SELECT * FROM (VALUES
    (1::bigint, '1O40tTTlV04kVPlBQ1YCn0o-2cV2PuWKX'),
    (2::bigint, '1yR6brg72hKyWXAx7WWjPPZFWj4nvA5xH'),
    (3::bigint, '1osQVQUpIs-4gtvOM8D2d4vvQCGp7akzq'),
    (4::bigint, '1WY3HfoCpavtmY7Hltc11v5a-WVtQ7cYy'),
    (5::bigint, '11ydfOb5kDvzUK2CZHwIeUf0fmvBULeZ0'),
    (6::bigint, '1xHPsyPFq1bmRbLUZIJpkXUYaqOxAOXOR'),
    (7::bigint, '1fW2p-bZLSWTVUH5W_MpUrMEd2_1TJ2re'),
    (8::bigint, '1wv44K05yuKSSdAMcEEXQGawVi2AqcjaM'),
    (9::bigint, '1ce-2Gd8R6CBGGx2m58I96wkGxmKEf-f4'),
    (10::bigint, '1rndguvn4YeF7J7BmaoEaw-d3izMKK0hR'),
    (11::bigint, '1kXmrdAd9MA2f86UDXhVWqcgC6Ugna2Ca'),
    (12::bigint, '171VV2sUCIY8E3w1oaBgiVXfZXCYyOR5m'),
    (13::bigint, '1iDKpFfkdTOFnxLciZPiKK3xzAA2VsH0_'),
    (14::bigint, '1bq_EUXi6lDRZkNwufY9xSzeWIta_m5to'),
    (15::bigint, '17bzRERC2VpziM8vY3QJjbvV3vx7gaiOB'),
    (16::bigint, '1090faDQU-6GNXBEbpMNDu4CDqh_kshW9'),
    (17::bigint, '17KdiCImZXY8isKzWcp14cDwe07XqvG2F'),
    (18::bigint, '1cK72jHuOyWN8kFOrBVGUwuLOQqN2EZgm'),
    (19::bigint, '1fQa3aHx2bqsGepbjhvM7g4QW6RKEoYF9'),
    (20::bigint, '12wRTDWpMOvMYTT3Td4mXISU0pGeDhxHE'),
    (21::bigint, '1LViXneYdy15Cb39Q6GT9Gx2rfjUMLhmV'),
    (22::bigint, '1a-Nucm-K6JoA1wrogi4_gS2-ampekwOq'),
    (23::bigint, '1UaGbjiC488xg9c8aW7fvjdokTSbG5g09'),
    (24::bigint, '1-9uXrI1DCcaXA9AncbA6AYH9TAy9UKQe'),
    (25::bigint, '1Npc8QwQayFUyI9Ur2g4jhDEQXBFkauJ0'),
    (26::bigint, '1t5rw9gVDsw_whx2saf4xI3p_kjAxPxzS'),
    (27::bigint, '1-uipHRCJhdSpECJNi1-S8TGvll6YRP3w'),
    (28::bigint, '1XMg0thbFBtW6_YyLdbjcEPQ3FXxQQB7u'),
    (29::bigint, '1SMNI9Ktud-rzLNQkSYoP8XKReJTNDjUV'),
    (30::bigint, '1iXQCmtc1a9bc1OvC8nX3gM3ACa4hQ0hd'),
    (32::bigint, '10hO_vIQ4tqNy3z-yo1Ut4-j0dUe2Jro6'),
    (33::bigint, '1A2Wc8Dmj6J9XwaCPHuO9utIII1SbEkf3'),
    (34::bigint, '1Xqqc5gBrYQWTo__QBZFRxnOGkqXHIBQf'),
    (35::bigint, '14k_VXhjGTNKiEZxtLCvksMbJJjYpXg1_'),
    (36::bigint, '1JxIunMig22BAdaR84ZIDRs6iPRNilsVV'),
    (37::bigint, '1jMlX5RXqdYkJgZC6Fpoo-UbAYqXJiewa'),
    (38::bigint, '1ZbaYdADVJm5WdDiu5zNFRKLmRi2tfrUM'),
    (40::bigint, '1P3TYjHYP4wcdjUFN9RFWvbF2pLebIb17'),
    (41::bigint, '1Y9dH1n_PFBfec-WqPA7O9LM-aC82xzIX'),
    (42::bigint, '19UnsB0BpL-GNntsT41v_Mejzjd9TiVGx'),
    (43::bigint, '1VdAA3wX5rUtvWZw0uZxZFhnb3HPHgRAp'),
    (45::bigint, '17pHdWwkxWcsSQpo9bsaN6B3CXP8-kF9x'),
    (46::bigint, '1V70cKDr8oYweDabJiJyeVCcbspZ3mZ35'),
    (47::bigint, '1gaPFQI3COFtNdGCrczWfCAEjhyyIQJHG'),
    (48::bigint, '1AdPHt6Yz1W4-Ma-xCrYQYOA51UB3UqPp'),
    (49::bigint, '1wvP0V2aO-uBEjXi8gDSVTsJSrKLRsIJB'),
    (50::bigint, '1Dkbma4pfU8jaIRkeMt4TZU9QwPi3rq6R'),
    (51::bigint, '1UZ_ckvZuL_WH2KxWb-pZvbaEvrlALaWK'),
    (52::bigint, '1mpHfOZQ3X2qUrisCkl-eKO8YlQnpdavG'),
    (53::bigint, '1oXrS5lIfeYMNoiXcoIgL4wVjfqq618HI'),
    (54::bigint, '17uCo6dDppNi_-A0Zojx6fJO5KUGJUWNd'),
    (55::bigint, '1J_ILuRyLBT1lLZgF9MSUX0eJBlcJFash'),
    (56::bigint, '1JhyMJCe3FLu4Cc40m7Tftm4a5_hlKIVz'),
    (57::bigint, '1Qk0CtUIK1YzvI8y5k4TgIGhEuWU2IA3Z')
  ) AS v(contratista_id, folder_id)
), cambios AS (
  SELECT c.contratista_id, c.carpeta_drive AS antes, 'https://drive.google.com/drive/folders/' || v.folder_id AS despues
  FROM contratistas c JOIN carpetas v ON v.contratista_id = c.contratista_id
  WHERE c.carpeta_drive IS DISTINCT FROM ('https://drive.google.com/drive/folders/' || v.folder_id)
), actualizado AS (
  UPDATE contratistas c SET carpeta_drive = cambios.despues, updated_at = NOW()
  FROM cambios
  WHERE c.contratista_id = cambios.contratista_id
  RETURNING c.contratista_id
)
INSERT INTO contratista_historial (contratista_id, autor_email, detalle, cambios)
SELECT cambios.contratista_id, NULL, 'Carpeta de Drive asignada desde "UP Carmen de Bolívar" (migración 076)',
  jsonb_build_array(jsonb_build_object('campo', 'carpetaDrive', 'antes', cambios.antes, 'despues', cambios.despues))
FROM cambios JOIN actualizado ON actualizado.contratista_id = cambios.contratista_id;
