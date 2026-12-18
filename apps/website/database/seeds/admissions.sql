-- 仅当该路径还不存在时创建演示页面。保留已发布、已下架及草稿页面的状态。
DO $demo$
DECLARE
    member_id uuid;
    new_page_id uuid;
    draft_id uuid;
BEGIN
    IF EXISTS (SELECT FROM web.page WHERE path = '/admissions') THEN
        RETURN;
    END IF;

    INSERT INTO core.member (auth_subject, display_name)
    VALUES ('demo:editor', '示例编辑')
    ON CONFLICT (auth_subject) DO NOTHING;
    SELECT id INTO member_id FROM core.member WHERE auth_subject = 'demo:editor';

    INSERT INTO web.page (path, page_type) VALUES ('/admissions', 'page')
    RETURNING id INTO new_page_id;

    INSERT INTO content.revision (page_id, version_no, title, body, author_id)
    VALUES (new_page_id, 1, '招生简章（演示）', '{
      "blocks": [
        {"type": "paragraph", "text": "本页用于演示官网发布流程，所列内容仅供开发联调。"},
        {"type": "paragraph", "text": "家长可在这里查看招生对象、报名时间和入园材料清单。"}
      ]
    }', member_id)
    RETURNING id INTO draft_id;
    PERFORM content.publish_revision(draft_id, member_id);
END;
$demo$;
