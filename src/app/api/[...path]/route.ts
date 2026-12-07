import { after } from 'next/server';
import { router } from '../../../server/router';

async function handle(request: Request) {
  const response = router.fetch(request);
  after(async () => {
    await response;
  });
  return response;
}

export { handle as GET, handle as POST, handle as PUT };
