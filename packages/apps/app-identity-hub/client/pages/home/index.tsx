import type { ReactElement } from 'react';
import { Navigate } from 'react-router';

/** The console opens on the identity hub persons list. */
export default function HomePage(): ReactElement {
  return <Navigate replace to='/persons' />;
}
