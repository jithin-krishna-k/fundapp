// The developer's maintenance account. It is always an admin, but it is not a fund member:
// it never gets a Member record, so it is not listed in members, does not vote, and is not
// charged weekly contributions.
export const DEVELOPER_ADMIN_EMAIL = "jithinkrishna526@gmail.com";

export const isDeveloperEmail = (email) => String(email || "").trim().toLowerCase() === DEVELOPER_ADMIN_EMAIL;
