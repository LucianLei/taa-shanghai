const text = (value, limit) => typeof value === 'string' && value.length > 0 && value.length <= limit;

export function validIdeaDiscussion({ideas, ideaLikes = [], ideaComments = []}) {
  const parents = new Set(ideas.map(item => item.id));
  const author = row => text(row.authorId,100) && text(row.author,80);
  const valid = rows => Array.isArray(rows) && rows.length <= 25000 && rows.every(row =>
    row && text(row.id,100) && parents.has(row.ideaId) && author(row)
  ) && new Set(rows.map(row => row.id)).size === rows.length;
  return ideas.every(row => (row.authorId === undefined && row.author === undefined) || author(row)) &&
    valid(ideaLikes) && new Set(ideaLikes.map(row=>JSON.stringify([row.ideaId,row.authorId]))).size === ideaLikes.length &&
    valid(ideaComments) && ideaComments.every(row=> text(row.body,2000) && row.body.trim() && text(row.created,40));
}
