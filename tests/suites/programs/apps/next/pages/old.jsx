export const getServerSideProps = async ({ query }) => ({ props: { a: query.a ?? null } });
export default function Old({ a }) { return <p>old {a}</p>; }
