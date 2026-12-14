-- 单个幼儿园官网建表脚本 · 官网管理员、官网页面、页面内容版本、官网素材、页面素材引用
-- 业务表：core.member、web.page、content.revision、evidence.source、content.revision_source
-- PostgreSQL 17。迁移程序统一管理事务。

CREATE SCHEMA core;
CREATE SCHEMA web;
CREATE SCHEMA content;
CREATE SCHEMA evidence;

-- 官网管理员。统一登录服务验证身份，这里保存本网站的管理资格。
CREATE TABLE core.member (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    auth_subject text NOT NULL UNIQUE CHECK (btrim(auth_subject) <> ''),
    display_name text NOT NULL CHECK (btrim(display_name) <> ''),
    active boolean NOT NULL DEFAULT true
);

-- 官网页面。网址路径在单个官网内唯一。
CREATE TABLE web.page (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    path text NOT NULL UNIQUE
        CHECK (path = '/' OR (path ~ '^/[^/?#[:space:]]+(/[^/?#[:space:]]+)*$')),
    page_type text NOT NULL CHECK (page_type IN ('home', 'page', 'listing', 'article')),
    parent_id uuid REFERENCES web.page(id) ON DELETE RESTRICT,
    nav_order integer CHECK (nav_order >= 0),
    live_revision_id uuid,
    CHECK ((path = '/') = (page_type = 'home')),
    CHECK (parent_id <> id),
    CHECK (page_type <> 'home' OR parent_id IS NULL)
);

CREATE INDEX page_by_parent ON web.page (parent_id, nav_order);

-- 页面内容版本。发布人和首次上线时间同时为空，表示草稿。
CREATE TABLE content.revision (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    page_id uuid NOT NULL REFERENCES web.page(id) ON DELETE RESTRICT,
    version_no integer NOT NULL CHECK (version_no > 0),
    title text NOT NULL CHECK (btrim(title) <> ''),
    body jsonb NOT NULL CHECK (
        jsonb_typeof(body) = 'object'
        AND jsonb_typeof(body -> 'blocks') IS NOT DISTINCT FROM 'array'
    ),
    author_id uuid NOT NULL REFERENCES core.member(id) ON DELETE RESTRICT,
    created_at timestamptz NOT NULL DEFAULT now(),
    published_by uuid REFERENCES core.member(id) ON DELETE RESTRICT,
    published_at timestamptz,
    UNIQUE (page_id, id),
    UNIQUE (page_id, version_no),
    CHECK ((published_by IS NULL) = (published_at IS NULL)),
    CHECK (published_at >= created_at)
);

ALTER TABLE web.page
    ADD CONSTRAINT live_revision_belongs_to_page
    FOREIGN KEY (id, live_revision_id) REFERENCES content.revision(page_id, id);

-- 官网素材。文件换版时新增一条记录，避免旧稿指向被覆盖的文件。
CREATE TABLE evidence.source (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    title text NOT NULL CHECK (btrim(title) <> ''),
    object_key text NOT NULL UNIQUE CHECK (btrim(object_key) <> ''),
    mime_type text NOT NULL CHECK (mime_type ~ '^[a-z0-9!#$&^_.+-]+/[a-z0-9!#$&^_.+-]+$'),
    public_use_ref text CHECK (btrim(public_use_ref) <> ''),
    valid_from timestamptz,
    valid_until timestamptz,
    withdrawn_at timestamptz,
    CHECK ((public_use_ref IS NULL) = (valid_from IS NULL)),
    CHECK (valid_until IS NULL OR (valid_from IS NOT NULL AND valid_until > valid_from))
);

-- 页面素材引用。正文可以在不同位置重复展示同一素材，关系只登记一次。
CREATE TABLE content.revision_source (
    revision_id uuid NOT NULL REFERENCES content.revision(id) ON DELETE RESTRICT,
    source_id uuid NOT NULL REFERENCES evidence.source(id) ON DELETE RESTRICT,
    PRIMARY KEY (revision_id, source_id)
);

CREATE INDEX revisions_by_source ON content.revision_source (source_id, revision_id);

CREATE FUNCTION evidence.is_public_at(
    p_source evidence.source, p_at timestamptz
) RETURNS boolean
LANGUAGE sql
IMMUTABLE
AS $$
    SELECT p_source.public_use_ref IS NOT NULL
       AND p_source.valid_from IS NOT NULL AND p_source.valid_from <= p_at
       AND (p_source.valid_until IS NULL OR p_at < p_source.valid_until)
       AND (p_source.withdrawn_at IS NULL OR p_at < p_source.withdrawn_at)
$$;

CREATE FUNCTION evidence.guard_file_identity() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    IF (NEW.id, NEW.object_key, NEW.mime_type) IS DISTINCT FROM (OLD.id, OLD.object_key, OLD.mime_type) THEN
        RAISE EXCEPTION '替换素材文件时，请登记新的素材' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER protect_file_identity
    BEFORE UPDATE ON evidence.source
    FOR EACH ROW EXECUTE FUNCTION evidence.guard_file_identity();

CREATE FUNCTION content.check_publishable(
    p_revision_id uuid, p_body jsonb, p_at timestamptz
) RETURNS void
LANGUAGE plpgsql
AS $$
BEGIN
    IF EXISTS (
        SELECT FROM jsonb_array_elements(p_body -> 'blocks') AS b(block)
        WHERE jsonb_typeof(b.block) <> 'object'
           OR (b.block ? 'source_id' AND (
                jsonb_typeof(b.block -> 'source_id') <> 'string'
                OR (b.block ->> 'source_id') !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
           ))
    ) THEN
        RAISE EXCEPTION '正文块必须是对象，素材编号必须是有效 UUID' USING ERRCODE = '23514';
    END IF;

    IF EXISTS (
        WITH body_sources AS (
            SELECT DISTINCT (b.block ->> 'source_id')::uuid AS source_id
            FROM jsonb_array_elements(p_body -> 'blocks') AS b(block)
            WHERE b.block ? 'source_id'
        ),
        recorded_sources AS (
            SELECT source_id FROM content.revision_source WHERE revision_id = p_revision_id
        )
        SELECT FROM body_sources b FULL JOIN recorded_sources r USING (source_id)
        WHERE b.source_id IS NULL OR r.source_id IS NULL
    ) THEN
        RAISE EXCEPTION '正文中的素材与页面素材引用表不一致' USING ERRCODE = '23514';
    END IF;

    PERFORM s.id
    FROM content.revision_source rs JOIN evidence.source s ON s.id = rs.source_id
    WHERE rs.revision_id = p_revision_id
    ORDER BY s.id FOR SHARE OF s;

    IF EXISTS (
        SELECT FROM content.revision_source rs JOIN evidence.source s ON s.id = rs.source_id
        WHERE rs.revision_id = p_revision_id AND NOT evidence.is_public_at(s, p_at)
    ) THEN
        RAISE EXCEPTION '稿件使用了未授权、未到生效时间、已到期或已撤回的素材'
            USING ERRCODE = '23514';
    END IF;
END;
$$;

CREATE FUNCTION content.guard_revision() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF NEW.published_at IS NOT NULL OR NEW.published_by IS NOT NULL THEN
            RAISE EXCEPTION '请先创建稿件草稿，再发布' USING ERRCODE = '23514';
        END IF;
        RETURN NEW;
    END IF;

    IF OLD.published_at IS NOT NULL THEN
        RAISE EXCEPTION '已发布的稿件版本已固定，修改请另建版本' USING ERRCODE = '23514';
    END IF;

    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;

    IF (NEW.id, NEW.page_id, NEW.version_no) IS DISTINCT FROM (OLD.id, OLD.page_id, OLD.version_no) THEN
        RAISE EXCEPTION '稿件编号、所属页面和版本号不可改写' USING ERRCODE = '23514';
    END IF;

    IF NEW.published_at IS NOT NULL THEN
        PERFORM FROM core.member WHERE id = NEW.published_by AND active FOR SHARE;
        IF NOT FOUND THEN
            RAISE EXCEPTION '需要启用的管理员发布稿件' USING ERRCODE = '23514';
        END IF;
        PERFORM content.check_publishable(NEW.id, NEW.body, statement_timestamp());
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER protect_revision
    BEFORE INSERT OR UPDATE OR DELETE ON content.revision
    FOR EACH ROW EXECUTE FUNCTION content.guard_revision();

CREATE FUNCTION content.guard_revision_source() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
    target_revision uuid;
    first_published_at timestamptz;
BEGIN
    IF TG_OP = 'UPDATE' THEN
        RAISE EXCEPTION '编辑草稿素材关系请增删引用记录' USING ERRCODE = '23514';
    ELSIF TG_OP = 'DELETE' THEN
        target_revision := OLD.revision_id;
    ELSE
        target_revision := NEW.revision_id;
    END IF;

    SELECT r.published_at INTO first_published_at
    FROM content.revision r WHERE r.id = target_revision FOR UPDATE;

    IF NOT FOUND OR first_published_at IS NOT NULL THEN
        RAISE EXCEPTION '只可编辑现有草稿的素材引用' USING ERRCODE = '23514';
    END IF;

    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER protect_revision_source
    BEFORE INSERT OR UPDATE OR DELETE ON content.revision_source
    FOR EACH ROW EXECUTE FUNCTION content.guard_revision_source();

CREATE FUNCTION web.guard_live_revision() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
    revision_body jsonb;
BEGIN
    IF NEW.live_revision_id IS NULL THEN
        RETURN NEW;
    END IF;

    SELECT r.body INTO revision_body
    FROM content.revision r
    WHERE (r.page_id, r.id) = (NEW.id, NEW.live_revision_id)
      AND r.published_at IS NOT NULL;

    IF NOT FOUND THEN
        RAISE EXCEPTION '当前上线版本必须是本页已发布的版本' USING ERRCODE = '23514';
    END IF;

    PERFORM content.check_publishable(NEW.live_revision_id, revision_body, statement_timestamp());
    RETURN NEW;
END;
$$;

CREATE TRIGGER validate_live_revision
    BEFORE INSERT OR UPDATE OF live_revision_id ON web.page
    FOR EACH ROW EXECUTE FUNCTION web.guard_live_revision();

-- 正常发布入口。锁定页面以串行处理同一页面的发布，再切换当前指针。
-- 恢复旧稿时保留该稿首次发布的时间和人员。
CREATE FUNCTION content.publish_revision(
    p_revision_id uuid, p_published_by uuid
) RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
    target_page uuid;
    first_published_at timestamptz;
BEGIN
    SELECT r.page_id INTO target_page FROM content.revision r WHERE r.id = p_revision_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION '找不到指定稿件' USING ERRCODE = '23503';
    END IF;

    PERFORM FROM web.page WHERE id = target_page FOR UPDATE;
    SELECT r.published_at INTO first_published_at
    FROM content.revision r WHERE r.id = p_revision_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION '找不到指定稿件' USING ERRCODE = '23503';
    END IF;

    PERFORM FROM core.member WHERE id = p_published_by AND active FOR SHARE;
    IF NOT FOUND THEN
        RAISE EXCEPTION '需要启用的管理员发布稿件' USING ERRCODE = '23514';
    END IF;

    IF first_published_at IS NULL THEN
        UPDATE content.revision
        SET published_by = p_published_by, published_at = statement_timestamp()
        WHERE id = p_revision_id;
    END IF;

    UPDATE web.page SET live_revision_id = p_revision_id WHERE id = target_page;
END;
$$;

-- 官网的公开读取入口。
CREATE VIEW web.servable_page AS
SELECT p.id AS page_id, p.path, p.page_type, p.parent_id, p.nav_order,
       r.id AS revision_id, r.title, r.body, r.published_at
FROM web.page p
JOIN content.revision r ON (r.page_id, r.id) = (p.id, p.live_revision_id)
WHERE r.published_at IS NOT NULL;

CREATE VIEW web.servable_media AS
SELECT p.page_id, p.revision_id, s.id AS source_id, s.title, s.object_key, s.mime_type
FROM web.servable_page p
JOIN content.revision_source rs ON rs.revision_id = p.revision_id
JOIN evidence.source s ON s.id = rs.source_id
WHERE evidence.is_public_at(s, statement_timestamp());
