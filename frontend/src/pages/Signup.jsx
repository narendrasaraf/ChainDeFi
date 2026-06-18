import React, { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';

const Signup = () => {
    const navigate = useNavigate();
    useEffect(() => {
        // Since Firebase passwordless email link handles both sign up and sign in 
        // through a single unified magic link flow, redirect the user to signin.
        navigate('/signin', { replace: true });
    }, [navigate]);

    return null;
};

export default Signup;
