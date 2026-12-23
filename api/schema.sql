-- Esquema de Mi Atril (MySQL 5.7+ / MariaDB 10.3+). La API lo aplica sola la
-- primera vez; también se puede importar a mano desde phpMyAdmin.
-- Todas las fechas son milisegundos desde 1970 (como en la app).

CREATE TABLE IF NOT EXISTS users (
  id CHAR(36) NOT NULL PRIMARY KEY,
  email VARCHAR(190) NOT NULL UNIQUE,
  name VARCHAR(80) NOT NULL DEFAULT '',
  created_at BIGINT NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Códigos de acceso de 6 dígitos enviados por mail (se guarda solo el hash).
CREATE TABLE IF NOT EXISTS login_codes (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  email VARCHAR(190) NOT NULL,
  code_hash CHAR(64) NOT NULL,
  expires_at BIGINT NOT NULL,
  attempts INT NOT NULL DEFAULT 0,
  used TINYINT NOT NULL DEFAULT 0,
  created_at BIGINT NOT NULL,
  INDEX idx_login_email (email)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Sesiones: se guarda el hash del token, nunca el token.
CREATE TABLE IF NOT EXISTS sessions (
  token_hash CHAR(64) NOT NULL PRIMARY KEY,
  user_id CHAR(36) NOT NULL,
  device VARCHAR(120) NOT NULL DEFAULT '',
  created_at BIGINT NOT NULL,
  last_used_at BIGINT NOT NULL,
  expires_at BIGINT NOT NULL,
  INDEX idx_sessions_user (user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS bands (
  id CHAR(36) NOT NULL PRIMARY KEY,
  name VARCHAR(120) NOT NULL,
  invite_code VARCHAR(16) NOT NULL UNIQUE,
  rev BIGINT NOT NULL DEFAULT 0,
  -- 1 = espacio "Personal" privado de un usuario (oculto, sin invitaciones).
  personal TINYINT NOT NULL DEFAULT 0,
  -- Cuándo se cargó el logo de la banda (0 = sin logo). Sirve de versión para los dispositivos.
  logo_at BIGINT NOT NULL DEFAULT 0,
  created_by CHAR(36) NOT NULL,
  created_at BIGINT NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS band_members (
  band_id CHAR(36) NOT NULL,
  user_id CHAR(36) NOT NULL,
  role VARCHAR(10) NOT NULL DEFAULT 'member',
  joined_at BIGINT NOT NULL,
  PRIMARY KEY (band_id, user_id),
  INDEX idx_members_user (user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Todo lo que se sincroniza: temas, proyectos, anotaciones y audios (metadatos).
-- "rev" crece con cada cambio de la banda: cada iPad pide "lo nuevo desde mi rev".
CREATE TABLE IF NOT EXISTS records (
  band_id CHAR(36) NOT NULL,
  kind VARCHAR(16) NOT NULL,
  id VARCHAR(120) NOT NULL,
  data MEDIUMTEXT NULL,
  updated_at BIGINT NOT NULL,
  rev BIGINT NOT NULL,
  deleted TINYINT NOT NULL DEFAULT 0,
  updated_by CHAR(36) NOT NULL,
  PRIMARY KEY (band_id, kind, id),
  INDEX idx_records_rev (band_id, rev)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS rate_limits (
  k CHAR(64) NOT NULL PRIMARY KEY,
  count INT NOT NULL,
  window_start BIGINT NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
